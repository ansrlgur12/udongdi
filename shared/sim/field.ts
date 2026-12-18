import type { Pos, World } from './world'

/**
 * 목표 쪽 길 지도 (flow field). 목표 점들에서 거꾸로 거리를 퍼뜨려 두고,
 * 길 위 어디서든 "어느 쪽으로 가면 가장 가까운 목표에 닿나"를 바로 고른다.
 * 몬스터 수백 마리가 같은 지도를 같이 쓰고, 목표나 바리게이트가 바뀔 때만 다시 만든다.
 */

/** 바리게이트가 길을 끊은 자리 (길마다 o 순서) */
export interface Cut {
  o: number
  /** 바리게이트 번호 */
  b: number
}
export type Cuts = Array<Cut[] | undefined>

/** 바리게이트를 어떻게 보나: 0 무시(내 편은 지나감), 1 못 지나감, 2 지나갈 수 있지만 아주 비쌈 */
export type CutMode = 0 | 1 | 2

export interface Goal extends Pos {
  /** 목표가 무엇인지 (호출한 쪽이 정한 번호) */
  id: number
}

export interface Field {
  mode: CutMode
  penalty: number
  /** 노드에서 가장 가까운 목표까지 */
  dist: Float64Array
  /** 노드에서 탈 길 */
  next: Int32Array
  /** 길마다 그 길 위 목표 */
  goalsOn: Array<Goal[] | undefined>
  goals: Goal[]
}

/** 길 e의 lo~hi 사이(양 끝 제외)에 있는 끊긴 자리 수 */
function cutsBetween(cuts: Cuts, e: number, lo: number, hi: number): number {
  const list = cuts[e]
  if (!list) return 0
  let n = 0
  for (const c of list) if (c.o > lo && c.o < hi) n++
  return n
}

function cutCost(mode: CutMode, penalty: number, n: number): number {
  if (n === 0 || mode === 0) return 0
  return mode === 1 ? Infinity : n * penalty
}

/** 이진 힙으로 다익스트라 */
export function buildField(world: World, goals: Goal[], cuts: Cuts, mode: CutMode, penalty: number): Field {
  const n = world.nodeCount
  const dist = new Float64Array(n).fill(Infinity)
  const next = new Int32Array(n).fill(-1)
  const goalsOn: Array<Goal[] | undefined> = new Array(world.edgeLen.length)
  const heapD: number[] = []
  const heapN: number[] = []
  const push = (d: number, v: number) => {
    let i = heapD.length
    heapD.push(d)
    heapN.push(v)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapD[p] < d || (heapD[p] === d && heapN[p] <= v)) break
      heapD[i] = heapD[p]
      heapN[i] = heapN[p]
      i = p
    }
    heapD[i] = d
    heapN[i] = v
  }
  const pop = () => {
    const top = heapN[0]
    const lastD = heapD.pop()!
    const lastN = heapN.pop()!
    if (heapD.length > 0) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= heapD.length) break
        if (c + 1 < heapD.length && (heapD[c + 1] < heapD[c] || (heapD[c + 1] === heapD[c] && heapN[c + 1] < heapN[c]))) c++
        if (heapD[c] > lastD || (heapD[c] === lastD && heapN[c] >= lastN)) break
        heapD[i] = heapD[c]
        heapN[i] = heapN[c]
        i = c
      }
      heapD[i] = lastD
      heapN[i] = lastN
    }
    return top
  }
  const relax = (v: number, d: number, e: number) => {
    if (d < dist[v] || (d === dist[v] && e < next[v])) {
      dist[v] = d
      next[v] = e
      push(d, v)
    }
  }
  for (const g of goals) {
    ;(goalsOn[g.e] ??= []).push(g)
    const len = world.edgeLen[g.e]
    relax(world.edgeA[g.e], g.o + cutCost(mode, penalty, cutsBetween(cuts, g.e, -1, g.o)), g.e)
    relax(world.edgeB[g.e], len - g.o + cutCost(mode, penalty, cutsBetween(cuts, g.e, g.o, len + 1)), g.e)
  }
  const done = new Uint8Array(n)
  while (heapD.length > 0) {
    const d0 = heapD[0]
    const v = pop()
    if (done[v] || d0 > dist[v]) continue
    done[v] = 1
    const list = world.adj[v]
    for (let k = 0; k < list.length; k++) {
      const e = list[k]
      const u = world.edgeA[e] === v ? world.edgeB[e] : world.edgeA[e]
      const len = world.edgeLen[e]
      const d = dist[v] + len + cutCost(mode, penalty, cutsBetween(cuts, e, -1, len + 1))
      if (d < Infinity) relax(u, d, e)
    }
  }
  return { mode, penalty, dist, next, goalsOn, goals }
}

/** 길 위 점에서 가장 가까운 목표까지 거리 (못 가면 Infinity) */
export function fieldCost(world: World, f: Field, cuts: Cuts, p: Pos): number {
  const len = world.edgeLen[p.e]
  let best = p.o + cutCost(f.mode, f.penalty, cutsBetween(cuts, p.e, -1, p.o)) + f.dist[world.edgeA[p.e]]
  const toB = len - p.o + cutCost(f.mode, f.penalty, cutsBetween(cuts, p.e, p.o, len + 1)) + f.dist[world.edgeB[p.e]]
  if (toB < best) best = toB
  const here = f.goalsOn[p.e]
  if (here)
    for (const g of here) {
      const lo = g.o < p.o ? g.o : p.o
      const hi = g.o < p.o ? p.o : g.o
      const d = hi - lo + cutCost(f.mode, f.penalty, cutsBetween(cuts, p.e, lo, hi))
      if (d < best) best = d
    }
  return best
}

export interface StepResult {
  /** 닿은 목표 (없으면 null) */
  goal: Goal | null
  /** 막아선 바리게이트 번호 (없으면 -1) */
  blockedBy: number
}

/** 바리게이트 바로 앞에서 멈추는 간격 */
const CUT_GAP = 0.5
/** 이만큼 안이면 목표에 닿은 것으로 */
const GOAL_EPS = 0.25

/**
 * f를 따라 p를 최대 move(m)만큼 움직인다 (p를 바꾼다).
 * 목표에 닿거나, 바리게이트 앞에 서면 멈춘다. reach: 목표에 이만큼 가까우면 닿은 것으로 (몬스터 공격 거리)
 */
export function stepOnField(world: World, f: Field, cuts: Cuts, p: Pos, move: number, reach = GOAL_EPS): StepResult {
  for (let guard = 0; guard < 8; guard++) {
    const len = world.edgeLen[p.e]
    const a = world.edgeA[p.e]
    const b = world.edgeB[p.e]
    // 노드 위에 서 있으면, 그 노드에서 가장 가까운 목표로 가는 길이 다른 길일 때 먼저 갈아탄다
    if (p.o <= 0 || p.o >= len) {
      const node = p.o <= 0 ? a : b
      const ne = f.next[node]
      if (ne >= 0 && ne !== p.e && f.dist[node] < Infinity) {
        p.e = ne
        p.o = world.edgeA[ne] === node ? 0 : world.edgeLen[ne]
        continue
      }
    }
    // 고를 수 있는 곳: a 끝, b 끝, 이 길 위 목표. 서 있는 끝으로 "가기"는 빼서 끝에서 제자리걸음하지 않게
    let bestCost = Infinity
    let target = -1
    let goal: Goal | null = null
    if (p.o > 0) {
      const c = p.o + cutCost(f.mode, f.penalty, cutsBetween(cuts, p.e, -1, p.o)) + f.dist[a]
      if (c < bestCost) {
        bestCost = c
        target = 0
      }
    }
    if (p.o < len) {
      const c = len - p.o + cutCost(f.mode, f.penalty, cutsBetween(cuts, p.e, p.o, len + 1)) + f.dist[b]
      if (c < bestCost) {
        bestCost = c
        target = len
      }
    }
    const here = f.goalsOn[p.e]
    if (here)
      for (const g of here) {
        const lo = g.o < p.o ? g.o : p.o
        const hi = g.o < p.o ? p.o : g.o
        const c = hi - lo + cutCost(f.mode, f.penalty, cutsBetween(cuts, p.e, lo, hi))
        if (c <= reach && (f.mode === 0 || cutsBetween(cuts, p.e, lo, hi) === 0)) return { goal: g, blockedBy: -1 }
        if (c < bestCost || (c === bestCost && goal === null)) {
          bestCost = c
          target = g.o
          goal = g
        }
      }
    if (bestCost === Infinity) return { goal: null, blockedBy: -1 }

    // 가는 길에 바리게이트가 있으면 그 앞까지만 (내 편은 지나간다)
    const forward = target > p.o
    let stopAt = target
    let blockedBy = -1
    const list = f.mode === 0 ? undefined : cuts[p.e]
    if (list) {
      let nearest = 0
      for (const c of list) {
        const ahead = forward ? c.o > p.o && c.o < target : c.o < p.o && c.o > target
        if (ahead && (blockedBy < 0 || (forward ? c.o < nearest : c.o > nearest))) {
          nearest = c.o
          blockedBy = c.b
        }
      }
      if (blockedBy >= 0) {
        stopAt = forward ? nearest - CUT_GAP : nearest + CUT_GAP
        goal = null
      }
    }
    const gap = forward ? stopAt - p.o : p.o - stopAt
    if (gap <= 0) return { goal, blockedBy }
    if (move < gap) {
      const o = forward ? p.o + move : p.o - move
      p.o = o < 0 ? 0 : o > len ? len : o
      return { goal: null, blockedBy: -1 }
    }
    move -= gap
    p.o = stopAt
    if (blockedBy >= 0) return { goal: null, blockedBy }
    if (goal) return { goal, blockedBy: -1 }
    // 노드에 닿았다: 다음 바퀴 맨 위에서 다음 길로 갈아탄다
  }
  return { goal: null, blockedBy: -1 }
}
