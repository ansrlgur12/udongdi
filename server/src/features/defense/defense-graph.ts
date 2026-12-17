import type { DefenseEdge, NodeId, Vec2 } from '@udongdi/shared/types'
import { isMajorRoad } from '@udongdi/shared/defense'

/**
 * 막기용 도로 그래프: 몬스터가 다니는 길만. 지도 타일의 도로에는 사람이 걷는 길도 다 들어 있어서
 * 그대로 쓰면 공원 산책로·계단·보도로 바리게이트를 돌아 들어온다. 그런 길은 뺀다.
 */
export const DEFENSE_EXCLUDED_HIGHWAYS = new Set(['footway', 'path', 'steps', 'cycleway', 'bridleway', 'pedestrian', 'corridor'])

/** 외곽과 안 이어진 작은 덩어리(주차장 안 길 조각 등)는 버린다: 길 개수가 이보다 적으면 */
const MIN_DETACHED_SEGMENTS = 4

type Segment = [NodeId, NodeId, string]

export interface DefenseGraph {
  nodes: number[]
  edges: DefenseEdge[]
  entries: number[]
}

const round1 = (v: number) => Math.round(v * 10) / 10

/** 선분 a→b가 원(중심 0,0, 반지름 r)과 만나는 t (0~1) 값들 */
function circleHits(a: Vec2, b: Vec2, r: number): number[] {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const A = dx * dx + dy * dy
  const B = 2 * (a.x * dx + a.y * dy)
  const C = a.x * a.x + a.y * a.y - r * r
  const disc = B * B - 4 * A * C
  if (A === 0 || disc < 0) return []
  const s = Math.sqrt(disc)
  return [(-B - s) / (2 * A), (-B + s) / (2 * A)].filter((t) => t >= 0 && t <= 1)
}

/**
 * 도로 타일에서 읽은 노드·구간으로 막기용 그래프를 만든다 (좌표는 맵 중심 기준 미터).
 * 1) 걷는 길을 빼고 2) 반경 radius 원으로 자르고 (원과 만나는 곳에 외곽 노드) 3) 외곽과 안 이어진 작은 조각을 버리고
 * 4) 갈림길·막다른 끝·외곽 노드만 남기고 그 사이를 선 하나로 묶는다
 */
export function buildDefenseGraph(positions: Map<NodeId, Vec2>, segments: Iterable<Segment>, radius: number): DefenseGraph {
  const pos = new Map<NodeId, Vec2>()
  const boundary = new Set<NodeId>()
  let nextId = -1
  const addBoundary = (p: Vec2) => {
    const id = nextId--
    pos.set(id, p)
    boundary.add(id)
    return id
  }
  // 원 위의 점은 밖으로 친다 (그 자리에 외곽 노드가 생긴다)
  const inside = (p: Vec2) => p.x * p.x + p.y * p.y < radius * radius

  // 1·2) 거르고 원으로 자르기
  const seen = new Set<string>()
  const kept: Segment[] = []
  for (const [a, b, highway] of segments) {
    if (a === b || DEFENSE_EXCLUDED_HIGHWAYS.has(highway)) continue
    const key = a < b ? `${a}-${b}` : `${b}-${a}`
    if (seen.has(key)) continue
    seen.add(key)
    const pa = positions.get(a)
    const pb = positions.get(b)
    if (!pa || !pb) continue
    const ina = inside(pa)
    const inb = inside(pb)
    if (ina) pos.set(a, pa)
    if (inb) pos.set(b, pb)
    if (ina && inb) {
      kept.push([a, b, highway])
      continue
    }
    const hits = circleHits(pa, pb, radius)
    const at = (t: number) => ({ x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t })
    if (ina && !inb && hits.length > 0) kept.push([a, addBoundary(at(hits[hits.length - 1])), highway])
    else if (!ina && inb && hits.length > 0) kept.push([addBoundary(at(hits[0])), b, highway])
    else if (!ina && !inb && hits.length === 2 && hits[1] - hits[0] > 1e-9) kept.push([addBoundary(at(hits[0])), addBoundary(at(hits[1])), highway])
  }

  // 3) 덩어리 나누기
  const adj = new Map<NodeId, Array<[NodeId, number]>>()
  kept.forEach(([a, b], i) => {
    if (!adj.has(a)) adj.set(a, [])
    if (!adj.has(b)) adj.set(b, [])
    adj.get(a)!.push([b, i])
    adj.get(b)!.push([a, i])
  })
  const dropped = new Set<NodeId>()
  const visited = new Set<NodeId>()
  for (const start of adj.keys()) {
    if (visited.has(start)) continue
    const comp: NodeId[] = [start]
    visited.add(start)
    let touchesBoundary = false
    const segs = new Set<number>()
    for (let k = 0; k < comp.length; k++) {
      const cur = comp[k]
      if (boundary.has(cur)) touchesBoundary = true
      for (const [next, si] of adj.get(cur)!) {
        segs.add(si)
        if (visited.has(next)) continue
        visited.add(next)
        comp.push(next)
      }
    }
    if (!touchesBoundary && segs.size < MIN_DETACHED_SEGMENTS) for (const id of comp) dropped.add(id)
  }

  // 4) 갈림길 사이를 선 하나로. 맵 중심(본진 자리)에서 가장 가까운 점은 선 중간이어도 노드로 남긴다
  let centerId: NodeId | undefined
  let centerD = Infinity
  for (const id of adj.keys()) {
    if (dropped.has(id)) continue
    const p = pos.get(id)!
    const d = Math.hypot(p.x, p.y)
    if (d < centerD) {
      centerD = d
      centerId = id
    }
  }
  const isJunction = (id: NodeId) => id === centerId || boundary.has(id) || adj.get(id)!.length !== 2
  const index = new Map<NodeId, number>()
  const nodes: number[] = []
  const indexOf = (id: NodeId) => {
    let i = index.get(id)
    if (i === undefined) {
      i = nodes.length / 2
      index.set(id, i)
      const p = pos.get(id)!
      nodes.push(round1(p.x), round1(p.y))
    }
    return i
  }
  const usedSeg = new Uint8Array(kept.length)
  const edges: DefenseEdge[] = []
  const walk = (start: NodeId, firstNext: NodeId, firstSeg: number) => {
    const chain: NodeId[] = [start]
    let cur = firstNext
    let seg = firstSeg
    let highway = kept[seg][2]
    usedSeg[seg] = 1
    chain.push(cur)
    while (!isJunction(cur) && cur !== start) {
      const nextPair = adj.get(cur)!.find(([, si]) => !usedSeg[si])
      if (!nextPair) break
      ;[, seg] = nextPair
      usedSeg[seg] = 1
      if (isMajorRoad(kept[seg][2]) && !isMajorRoad(highway)) highway = kept[seg][2]
      cur = nextPair[0]
      chain.push(cur)
    }
    const points: number[] = []
    for (const id of chain) {
      const p = pos.get(id)!
      points.push(round1(p.x), round1(p.y))
    }
    edges.push({ a: indexOf(chain[0]), b: indexOf(chain[chain.length - 1]), highway, points })
  }
  for (const [id, list] of adj) {
    if (dropped.has(id) || !isJunction(id)) continue
    for (const [next, si] of list) if (!usedSeg[si]) walk(id, next, si)
  }
  // 갈림길 없이 한 바퀴 도는 길 (고리): 아무 점에서 시작
  for (const [id, list] of adj) {
    if (dropped.has(id)) continue
    for (const [next, si] of list) if (!usedSeg[si]) walk(id, next, si)
  }

  const entries = [...boundary].filter((id) => index.has(id)).map((id) => index.get(id)!)
  return { nodes, edges, entries }
}
