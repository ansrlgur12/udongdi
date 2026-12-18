import type { StoreKind } from '../types'
import { SIM } from './config'
import { createGame, inBuildRange, step, type Command, type Game, type Mode } from './engine'
import { buildField, fieldCost, type Field } from './field'
import { hashState } from './hash'
import { distToRing, posXY, type Pos, type World } from './world'

/**
 * Node 시뮬레이터용 정해진 전략 (밸런스 맞추기). 판 계산과 똑같이 명령만 낸다.
 *  - idle: 본진만 먹고 아무것도 안 한다 (무료 병력 1명만)
 *  - wall: 본진을 먹고, 외곽에서 본진까지 길을 가장 적은 바리게이트로 막고(최소 절단), 바리게이트 옆에 타워, 병영과 병력
 */

export type StrategyName = 'idle' | 'wall'

export interface Strategy {
  name: string
  decide: (game: Game) => Command[]
}

/** 맵 중심에서 가장 가까운 그 크기 가게. 없으면 아무 가게 */
export function pickBase(world: World, kind: StoreKind): number {
  let best = -1
  let bestD = Infinity
  world.stores.forEach((s, i) => {
    const d = s.x * s.x + s.y * s.y + (s.kind === kind ? 0 : 1e12)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/**
 * 외곽(entries)에서 본진 앞 길(양 끝 노드)까지 길을 끊는 가장 적은 길 묶음 (본진에 가장 가까운 쪽).
 * 길마다 용량 1인 최대 흐름 (에드먼즈-카프)
 */
export function minCutNearBase(world: World, base: Pos): number[] {
  const n = world.nodeCount
  const S = n
  const sinkA = world.edgeA[base.e]
  const sinkB = world.edgeB[base.e]
  // 흐름: 길마다 a→b, b→a 방향 흐름 (-1, 0, 1)
  const flow = new Int8Array(world.edgeLen.length)
  const isSink = (v: number) => v === sinkA || v === sinkB
  // 남은 용량: u에서 길 e로 나갈 수 있나
  const canGo = (u: number, e: number) => {
    if (e === base.e) return false
    const f = flow[e]
    return world.edgeA[e] === u ? f < 1 : f > -1
  }
  const prevEdge = new Int32Array(n)
  const prevNode = new Int32Array(n)
  for (let iter = 0; iter < 200; iter++) {
    prevNode.fill(-2)
    const queue: number[] = []
    for (const v of world.entries) {
      if (isSink(v)) return []
      prevNode[v] = S
      queue.push(v)
    }
    let found = -1
    for (let qi = 0; qi < queue.length && found < 0; qi++) {
      const u = queue[qi]
      for (const e of world.adj[u]) {
        if (!canGo(u, e)) continue
        const v = world.edgeA[e] === u ? world.edgeB[e] : world.edgeA[e]
        if (prevNode[v] !== -2) continue
        prevNode[v] = u
        prevEdge[v] = e
        if (isSink(v)) {
          found = v
          break
        }
        queue.push(v)
      }
    }
    if (found < 0) break
    // 흐름 보내기
    for (let v = found; prevNode[v] !== S; v = prevNode[v]) {
      const e = prevEdge[v]
      const u = prevNode[v]
      flow[e] += world.edgeA[e] === u ? 1 : -1
    }
  }
  // 본진 쪽: 남은 용량으로 본진(sink)에 닿을 수 있는 노드
  const sinkSide = new Uint8Array(n)
  const queue = [sinkA, sinkB]
  sinkSide[sinkA] = 1
  sinkSide[sinkB] = 1
  for (let qi = 0; qi < queue.length; qi++) {
    const v = queue[qi]
    for (const e of world.adj[v]) {
      if (e === base.e) continue
      const u = world.edgeA[e] === v ? world.edgeB[e] : world.edgeA[e]
      if (sinkSide[u]) continue
      // u → v로 더 보낼 수 있으면 u도 본진 쪽
      if (canGo(u, e)) {
        sinkSide[u] = 1
        queue.push(u)
      }
    }
  }
  const cut: number[] = []
  for (let e = 0; e < world.edgeLen.length; e++) {
    if (e === base.e) continue
    const a = world.edgeA[e]
    const b = world.edgeB[e]
    if (sinkSide[a] !== sinkSide[b]) cut.push(e)
  }
  return cut
}

/** 길 e에서 본진 쪽 끝 가까이 (끝에서 8m, 짧으면 가운데) */
function nearSinkSide(world: World, e: number, sinkSide: (v: number) => boolean): Pos {
  const len = world.edgeLen[e]
  const back = Math.min(8, len / 2)
  return sinkSide(world.edgeB[e]) ? { e, o: len - back } : { e, o: back }
}

export function makeStrategy(name: StrategyName, kind: StoreKind): Strategy {
  let plan: Pos[] | null = null
  let towerFor: number[] = []
  let barracks = -1
  /** 지었다가 부서진 건물: 다시 짓지 않는다 (바깥에 짓고 부서지고 또 짓는 걸 끝없이 되풀이하지 않게) */
  const built = new Set<number>()
  const burned = new Set<number>()
  return {
    name: `${name}-${kind}`,
    decide(game) {
      const { state, world } = game
      const out: Command[] = []
      const tick = state.tick
      if (tick % SIM.tickHz !== 0) return out
      const p = state.players[0]
      if (!p.alive) return out
      if (p.base < 0) {
        if (p.capturing < 0) {
          const s = pickBase(world, kind)
          if (s >= 0) out.push({ tick, player: 0, kind: 'capture', store: s })
        }
        return out
      }
      const base = world.stores[p.base].access
      /** 가서 지을 건물이 있으면 그리로, 없으면 본진 앞(바리게이트 안쪽)으로 */
      const goTo = (to: Pos) => {
        if (!p.goal && (p.pos.e !== to.e || Math.abs(p.pos.o - to.o) > 1)) out.push({ tick, player: 0, kind: 'move', e: to.e, o: to.o })
      }
      if (name === 'idle') {
        goTo(base)
        return out
      }
      let money = p.money
      if (!plan) {
        const cut = minCutNearBase(world, base)
        // 본진 쪽 끝: 길 양 끝 중 본진에 더 가까운 쪽 (좌표로 충분)
        const bx = world.stores[p.base].x
        const by = world.stores[p.base].y
        const d = (v: number) => (world.nodeX[v] - bx) * (world.nodeX[v] - bx) + (world.nodeY[v] - by) * (world.nodeY[v] - by)
        plan = cut.map((e) => nearSinkSide(world, e, (v) => d(v) <= d(world.edgeA[e] === v ? world.edgeB[e] : world.edgeA[e])))
        towerFor = plan.map(() => -1)
      }
      for (const i of built)
        if (state.buildings[i].kind === 0) {
          built.delete(i)
          burned.add(i)
        }
      const inside = insideWall(game)
      // 길에서 걸어가 지을 수 있는 건물만 (캐릭터가 건물 가까이 가야 지을 수 있다)
      const usable = (i: number) => !burned.has(i) && reachable(world, i)
      /** 지을 것 하나: 가까우면 짓고, 멀면 그 건물 앞 길로 걸어간다 (한 번에 하나씩) */
      let walking = false
      const build = (kind: 'tower' | 'barracks', b: number): boolean => {
        if (walking) return false
        if (!inBuildRange(world, p, b)) {
          // 바리게이트 너머라 걸어갈 수 없는 건물은 버린다
          const to = world.buildings[b].access
          const f = buildField(world, [{ ...to, id: 0 }], game.cache.cuts, 1, 0)
          if (fieldCost(world, f, game.cache.cuts, p.pos) === Infinity) {
            burned.add(b)
            return false
          }
          walking = true
          goTo(world.buildings[b].access)
          return false
        }
        out.push({ tick, player: 0, kind, building: b })
        built.add(b)
        return true
      }
      /** 안쪽 건물을 먼저, 없으면 (부서진 적 없는) 바깥 건물 */
      const pick = (at: Pos, maxDist: number) => {
        const b = nearestPlainBuilding(game, at, maxDist, (i) => usable(i) && inside(i))
        return b >= 0 ? b : nearestPlainBuilding(game, at, maxDist, usable)
      }
      // 1) 바리게이트 자리마다 가까운 (안쪽) 건물 하나를 타워로
      plan.forEach((at, i) => {
        if (towerFor[i] >= 0 && state.buildings[towerFor[i]].kind === 1) return
        if (money < SIM.tower.cost) return
        const b = towerFor[i] >= 0 && state.buildings[towerFor[i]].kind === 0 && usable(towerFor[i]) ? towerFor[i] : pick(at, 40)
        if (b < 0) return
        towerFor[i] = b
        if (build('tower', b)) money -= SIM.tower.cost
      })
      // 2) 바리게이트 (부서졌으면 다시). 캐릭터도 넘지 못하니 타워를 먼저 짓고, 캐릭터가 본진 앞에 있을 때만 막는다. 보스가 있으면 다시 짓지 않는다:
      //    보스는 병력보다 멀리 쏴서 바깥에서 바리게이트만 부수니, 안으로 들여 병력으로 잡는다
      const bossOut = state.monsters.some((m) => m.boss > 0)
      const home = !walking && !p.goal && p.pos.e === base.e
      plan.forEach((at) => {
        if (!home) return
        if (bossOut && state.barricades.some((b) => b.at.e === at.e && Math.abs(b.at.o - at.o) < 1)) return
        const alive = state.barricades.some((b) => b.alive && b.at.e === at.e && Math.abs(b.at.o - at.o) < 1)
        if (!alive && money >= SIM.barricade.cost) {
          out.push({ tick, player: 0, kind: 'barricade', e: at.e, o: at.o })
          money -= SIM.barricade.cost
        }
      })
      // 3) 병영 하나와 병력
      if (barracks < 0 || state.buildings[barracks].kind !== 2) {
        if (money >= SIM.barracks.cost) {
          const b = barracks >= 0 && state.buildings[barracks].kind === 0 && usable(barracks) ? barracks : pick(base, 200)
          if (b >= 0) {
            barracks = b
            if (build('barracks', b)) money -= SIM.barracks.cost
          }
        }
      } else {
        // 몬스터가 붙은 바리게이트 안쪽으로 병력을 보낸다 (바리게이트 너머로 쏜다)
        const hot = plan.findIndex((at) => state.monsters.some((m) => m.slot >= 0 && m.pos.e === at.e && Math.abs(m.pos.o - at.o) < 20))
        const want = hot >= 0 ? plan[hot] : null
        const now = state.buildings[barracks].rally
        if (want && (!now || now.e !== want.e || Math.abs(now.o - want.o) > 1)) out.push({ tick, player: 0, kind: 'rally', building: barracks, e: want.e, o: want.o })
        const troops = state.troops.length + state.buildings[barracks].queue
        if (troops < 6 + state.wave && money >= SIM.troop.cost) {
          out.push({ tick, player: 0, kind: 'troop', building: barracks })
          money -= SIM.troop.cost
        }
      }
      // 4) 남는 돈은 타워를 더
      if (money >= SIM.tower.cost * 2) {
        for (const at of plan) {
          const b = pick(at, 60)
          if (b >= 0) {
            build('tower', b)
            break
          }
        }
      }
      if (!walking) goTo(base)
      return out
    },
  }
}

/** 건물 앞 길 점에서 지을 수 있는 거리인가 */
function reachable(world: World, i: number): boolean {
  const w = world.buildings[i]
  const at = { x: 0, y: 0 }
  posXY(world, w.access.e, w.access.o, at)
  const r = SIM.player.buildRange
  if (w.ring) return distToRing(w.ring, at.x, at.y) <= r - 1
  return (w.x - at.x) * (w.x - at.x) + (w.y - at.y) * (w.y - at.y) <= (r + 9) * (r + 9)
}

/**
 * 바리게이트 안쪽 건물만 (외곽에서 바리게이트를 안 넘고는 못 닿는 곳).
 * 바깥에 지으면 몬스터가 몰려가 금방 부수고, 다시 지으면 또 몰려가 웨이브가 끝나지 않는다
 */
function insideWall(game: Game): (i: number) => boolean {
  const { world } = game
  let f: Field | null = null
  return (i) => {
    f ??= buildField(world, world.entries.map((v, k) => { const e = world.adj[v][0]; return { e, o: world.edgeA[e] === v ? 0 : world.edgeLen[e], id: k } }), game.cache.cuts, 1, 0)
    return fieldCost(world, f, game.cache.cuts, world.buildings[i].access) === Infinity
  }
}

function nearestPlainBuilding(game: Game, at: Pos, maxDist: number, ok: (i: number) => boolean = () => true): number {
  const { world, state } = game
  const pt = { x: 0, y: 0 }
  // 길 위 점 좌표
  const cum = world.edgeCum[at.e]
  const pts = world.edgePts[at.e]
  let k = 0
  while (k + 2 < cum.length && cum[k + 1] < at.o) k++
  const seg = cum[k + 1] - cum[k]
  const t = seg > 0 ? (at.o - cum[k]) / seg : 0
  pt.x = pts[k * 2] + (pts[k * 2 + 2] - pts[k * 2]) * t
  pt.y = pts[k * 2 + 1] + (pts[k * 2 + 3] - pts[k * 2 + 1]) * t
  let best = -1
  let bestD = maxDist * maxDist
  world.buildings.forEach((b, i) => {
    if (state.buildings[i].kind !== 0 || !ok(i)) return
    const d = (b.x - pt.x) * (b.x - pt.x) + (b.y - pt.y) * (b.y - pt.y)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

export interface SimResult {
  strategy: string
  seed: number
  outcome: 'won' | 'lost' | 'timeout'
  /** 무너진(또는 마지막) 웨이브 */
  wave: number
  /** 판 안 시간 (초) */
  seconds: number
  /** 진행한 틱 수 */
  ticks: number
  kills: number
  money: number
  barricades: number
  towers: number
  troops: number
  hash: string
  /** 낸 명령 (같은 시드로 다시 돌리면 같은 해시가 나와야 한다) */
  commands: Command[]
  /** 계산에 걸린 시간 (ms) */
  elapsedMs: number
}

/** 전략으로 판을 끝까지 돌린다 */
export function simulate(world: World, strategy: Strategy, opts: { seed: number; mode?: Mode; maxSeconds?: number }): SimResult {
  const t0 = Date.now()
  const game = createGame(world, { seed: opts.seed, mode: opts.mode ?? 'wave' })
  const commands: Command[] = []
  const maxTicks = (opts.maxSeconds ?? 3 * 60 * 60) * SIM.tickHz
  while (game.state.phase !== 'won' && game.state.phase !== 'lost' && game.state.tick < maxTicks) {
    const cmds = strategy.decide(game)
    commands.push(...cmds)
    step(game, cmds)
  }
  return summarize(game, strategy.name, opts.seed, commands, Date.now() - t0)
}

/** 명령 기록으로 판을 다시 돌린다 (기록 확인용) */
export function replay(world: World, commands: Command[], opts: { seed: number; mode?: Mode; ticks: number }): Game {
  const game = createGame(world, { seed: opts.seed, mode: opts.mode ?? 'wave' })
  let ci = 0
  while (game.state.tick < opts.ticks && game.state.phase !== 'won' && game.state.phase !== 'lost') {
    const now: Command[] = []
    while (ci < commands.length && commands[ci].tick === game.state.tick) now.push(commands[ci++])
    step(game, now)
  }
  return game
}

function summarize(game: Game, strategy: string, seed: number, commands: Command[], elapsedMs: number): SimResult {
  const { state } = game
  return {
    strategy,
    seed,
    outcome: state.phase === 'won' ? 'won' : state.phase === 'lost' ? 'lost' : 'timeout',
    wave: state.wave,
    seconds: Math.round(state.tick / SIM.tickHz),
    ticks: state.tick,
    kills: state.kills,
    money: Math.floor(state.players[0].money),
    barricades: state.barricades.filter((b) => b.alive).length,
    towers: state.buildings.filter((b) => b.kind === 1).length,
    troops: state.troops.length,
    hash: hashState(state),
    commands,
    elapsedMs,
  }
}
