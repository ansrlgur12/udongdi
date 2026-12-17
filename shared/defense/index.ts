import type { DefenseMap } from '../types'

/**
 * 막기 판정 (1단계 지도 검증용, 나중에 게임 계산 엔진도 같이 쓴다).
 *
 * 바리게이트는 길 위 한 점에 길을 가로지르는 짧은 선으로 놓는다. 그 선과 만나는 길은 모두 끊긴다.
 * 그래서 큰길의 오는 차선·가는 차선처럼 나란히 따로 그려진 선도 바리게이트 하나로 같이 막힌다
 * (선을 합치는 대신 막는 쪽을 넓게). 몬스터는 맵 외곽(entries)에서 들어와 끊기지 않은 길로만 다닌다.
 */

/** 큰길: 차선이 둘로 나뉘어 그려지는 경우가 많아 바리게이트를 넓게 놓는다 */
const MAJOR = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link'])

export const isMajorRoad = (highway: string) => MAJOR.has(highway)

/** 바리게이트 선의 반 길이 (m). 큰길은 나뉜 차선 둘(보통 10~30m 떨어짐)을 다 덮게, 골목은 옆 골목을 건드리지 않게 */
export const BARRICADE_HALF_WIDTH_M = { major: 18, minor: 6 }

/** 길에서 이보다 멀리 누르면 바리게이트를 놓지 않는다 */
export const BARRICADE_SNAP_M = 40

export interface Barricade {
  /** 길 위 놓은 점 */
  x: number
  y: number
  /** 길 방향 (단위 벡터). 바리게이트는 이와 수직으로 놓인다 */
  dx: number
  dy: number
  halfWidth: number
  /** 놓은 길 (edges 번호) */
  edge: number
}

/** p에서 가장 가까운 길 위 점. 길이 없으면 null */
export function nearestOnEdges(map: DefenseMap, px: number, py: number) {
  let best: { edge: number; x: number; y: number; dx: number; dy: number; dist: number } | null = null
  map.edges.forEach((e, i) => {
    const pts = e.points
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k]
      const ay = pts[k + 1]
      const sx = pts[k + 2] - ax
      const sy = pts[k + 3] - ay
      const len2 = sx * sx + sy * sy
      if (len2 === 0) continue
      const t = Math.max(0, Math.min(1, ((px - ax) * sx + (py - ay) * sy) / len2))
      const qx = ax + sx * t
      const qy = ay + sy * t
      const dist = Math.hypot(px - qx, py - qy)
      if (!best || dist < best.dist) {
        const len = Math.sqrt(len2)
        best = { edge: i, x: qx, y: qy, dx: sx / len, dy: sy / len, dist }
      }
    }
  })
  return best as { edge: number; x: number; y: number; dx: number; dy: number; dist: number } | null
}

/** p 가까운 길에 바리게이트를 놓는다. 길이 BARRICADE_SNAP_M 안에 없으면 null */
export function placeBarricade(map: DefenseMap, px: number, py: number): Barricade | null {
  const near = nearestOnEdges(map, px, py)
  if (!near || near.dist > BARRICADE_SNAP_M) return null
  const halfWidth = isMajorRoad(map.edges[near.edge].highway) ? BARRICADE_HALF_WIDTH_M.major : BARRICADE_HALF_WIDTH_M.minor
  return { x: near.x, y: near.y, dx: near.dx, dy: near.dy, halfWidth, edge: near.edge }
}

/** 바리게이트 선의 양 끝 [x1, y1, x2, y2] */
export function barricadeLine(b: Barricade): [number, number, number, number] {
  // 길 방향에 수직
  const nx = -b.dy
  const ny = b.dx
  return [b.x - nx * b.halfWidth, b.y - ny * b.halfWidth, b.x + nx * b.halfWidth, b.y + ny * b.halfWidth]
}

/** 두 선분이 만나는지 (끝점이 닿아도 만난 것으로) */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
  return d1 * d2 <= 0 && d3 * d4 <= 0
}

/** 바리게이트들에 끊기는 길 (edges 번호) */
export function cutEdges(map: DefenseMap, barricades: Barricade[]): Set<number> {
  const cut = new Set<number>()
  for (const b of barricades) {
    cut.add(b.edge)
    const [x1, y1, x2, y2] = barricadeLine(b)
    const minX = Math.min(x1, x2)
    const maxX = Math.max(x1, x2)
    const minY = Math.min(y1, y2)
    const maxY = Math.max(y1, y2)
    map.edges.forEach((e, i) => {
      if (cut.has(i)) return
      const pts = e.points
      for (let k = 0; k + 3 < pts.length; k += 2) {
        const ax = pts[k]
        const ay = pts[k + 1]
        const bx = pts[k + 2]
        const by = pts[k + 3]
        if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX || Math.max(ay, by) < minY || Math.min(ay, by) > maxY) continue
        if (crosses(ax, ay, bx, by, x1, y1, x2, y2)) {
          cut.add(i)
          return
        }
      }
    })
  }
  return cut
}

/** 길 하나의 상태: 외곽과 원래 안 이어짐 / 몬스터가 닿음 / 막혀서 안전 / 바리게이트로 끊김 */
export const EdgeState = { Detached: 0, Reached: 1, Safe: 2, Cut: 3 } as const

/** 외곽(entries)에서 끊기지 않은 길로 닿는 노드 */
function reachNodes(map: DefenseMap, cut: Set<number>): Uint8Array {
  const n = map.nodes.length / 2
  const adj: number[][] = Array.from({ length: n }, () => [])
  map.edges.forEach((e, i) => {
    if (cut.has(i)) return
    adj[e.a].push(e.b)
    adj[e.b].push(e.a)
  })
  const seen = new Uint8Array(n)
  const stack: number[] = []
  for (const s of map.entries) {
    if (seen[s]) continue
    seen[s] = 1
    stack.push(s)
  }
  while (stack.length > 0) {
    const cur = stack.pop()!
    for (const next of adj[cur]) {
      if (seen[next]) continue
      seen[next] = 1
      stack.push(next)
    }
  }
  return seen
}

/** 맵 중심(본진 자리)에서 가장 가까운 노드 */
export function centerNode(map: DefenseMap): number {
  let best = -1
  let bestD = Infinity
  for (let i = 0; i < map.nodes.length; i += 2) {
    const d = Math.hypot(map.nodes[i], map.nodes[i + 1])
    if (d < bestD) {
      bestD = d
      best = i / 2
    }
  }
  return best
}

export interface ReachResult {
  /** edges 순서대로 EdgeState */
  edges: Uint8Array
  /** 맵 중심 노드에 몬스터가 닿는지 */
  centerReached: boolean
}

/**
 * 바리게이트를 놓은 뒤 길마다 몬스터가 닿는지. base는 바리게이트 없이 닿는 노드 (reachBase로 한 번 구해 둔다)
 */
export function reach(map: DefenseMap, cut: Set<number>, base: Uint8Array): ReachResult {
  const seen = reachNodes(map, cut)
  const edges = new Uint8Array(map.edges.length)
  map.edges.forEach((e, i) => {
    if (cut.has(i)) edges[i] = EdgeState.Cut
    else if (seen[e.a] || seen[e.b]) edges[i] = EdgeState.Reached
    else if (base[e.a] || base[e.b]) edges[i] = EdgeState.Safe
    else edges[i] = EdgeState.Detached
  })
  const center = centerNode(map)
  return { edges, centerReached: center >= 0 && seen[center] === 1 }
}

/** 바리게이트 없이 외곽에서 닿는 노드 */
export const reachBase = (map: DefenseMap) => reachNodes(map, new Set())

// ── 몬스터 길 지도 (flow field) ─────────────────────────────────

/** 길(edge)마다 선 길이 (m) */
export function edgeLengths(map: DefenseMap): Float64Array {
  const out = new Float64Array(map.edges.length)
  map.edges.forEach((e, i) => {
    let len = 0
    for (let k = 2; k < e.points.length; k += 2) len += Math.hypot(e.points[k] - e.points[k - 2], e.points[k + 1] - e.points[k - 1])
    out[i] = len
  })
  return out
}

/** 바리게이트로 끊긴 길은 이만큼(m) 먼 것으로 친다. 본진까지 길이 다 막혔으면 가장 가까운 바리게이트로 몰려간다 */
export const CUT_PENALTY_M = 1_000_000

export interface FlowField {
  /** 몬스터가 가는 곳 (본진 노드) */
  target: number
  /** 노드마다 다음에 탈 길 번호. 본진이거나 길이 없으면 -1 */
  next: Int32Array
  /** 노드마다 본진까지 거리 (끊긴 길은 CUT_PENALTY_M을 더한다). 못 가면 Infinity */
  dist: Float64Array
}

/**
 * 모든 노드에서 본진까지 가장 짧은 길 (몬스터가 공용으로 쓰는 길 지도).
 * 몬스터는 노드에 닿을 때마다 next[노드] 길을 타면 된다. 바리게이트가 바뀔 때만 다시 만든다
 */
export function flowField(map: DefenseMap, cut: Set<number>, lengths: Float64Array, target = centerNode(map)): FlowField {
  const n = map.nodes.length / 2
  const adj: number[][] = Array.from({ length: n }, () => [])
  map.edges.forEach((e, i) => {
    adj[e.a].push(i)
    adj[e.b].push(i)
  })
  const dist = new Float64Array(n).fill(Infinity)
  const next = new Int32Array(n).fill(-1)
  if (target < 0) return { target, next, dist }
  // 이진 힙 (거리, 노드)
  const heapD: number[] = []
  const heapN: number[] = []
  const push = (d: number, v: number) => {
    let i = heapD.length
    heapD.push(d)
    heapN.push(v)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapD[p] <= d) break
      heapD[i] = heapD[p]
      heapN[i] = heapN[p]
      i = p
    }
    heapD[i] = d
    heapN[i] = v
  }
  const pop = (): number => {
    const top = heapN[0]
    const lastD = heapD.pop()!
    const lastN = heapN.pop()!
    if (heapD.length > 0) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= heapD.length) break
        if (c + 1 < heapD.length && heapD[c + 1] < heapD[c]) c++
        if (heapD[c] >= lastD) break
        heapD[i] = heapD[c]
        heapN[i] = heapN[c]
        i = c
      }
      heapD[i] = lastD
      heapN[i] = lastN
    }
    return top
  }
  dist[target] = 0
  push(0, target)
  const done = new Uint8Array(n)
  while (heapD.length > 0) {
    const d0 = heapD[0]
    const v = pop()
    if (done[v] || d0 > dist[v]) continue
    done[v] = 1
    for (const ei of adj[v]) {
      const e = map.edges[ei]
      const u = e.a === v ? e.b : e.a
      const d = dist[v] + lengths[ei] + (cut.has(ei) ? CUT_PENALTY_M : 0)
      if (d < dist[u]) {
        dist[u] = d
        next[u] = ei
        push(d, u)
      }
    }
  }
  return { target, next, dist }
}
