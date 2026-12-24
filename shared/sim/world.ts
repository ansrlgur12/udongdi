import type { DefenseMap, StoreKind } from '../types'
import { isMajorRoad } from '../defense'
import { SIM } from './config'
import { buildNav, type Nav } from './nav'

/**
 * 판이 도는 동네 (바뀌지 않는 것). 서버가 준 DefenseMap에서 한 번 만든다.
 * 같은 DefenseMap이면 어느 기기에서든 똑같이 만들어지도록 사칙연산과 Math.sqrt만 쓴다
 * (Math.hypot·sin·cos·pow는 기기마다 끝자리가 다를 수 있다).
 */

/** 길 위 한 점: 길(edge) 번호와 a 끝에서 걸어온 거리 (m) */
export interface Pos {
  e: number
  o: number
}

export interface WorldStore {
  kind: StoreKind
  name: string
  x: number
  y: number
  /** 가게를 붙인 건물 윤곽 (그리기용, 없으면 null) */
  building: { height: number; ring: number[] } | null
  /** 가게에서 가장 가까운 길 위 점 (캐릭터가 점령하러 가는 곳, 몬스터가 때리러 가는 곳) */
  access: Pos
}

export interface WorldBuilding {
  x: number
  y: number
  height: number
  access: Pos
  /** 건물 윤곽 (없으면 null: 가운데 점만 안다) */
  ring: number[] | null
}

/** 캐릭터가 지나가지 못하는 건물 윤곽 */
export interface Wall {
  ring: number[]
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface World {
  map: DefenseMap
  nodeCount: number
  nodeX: Float64Array
  nodeY: Float64Array
  edgeA: Int32Array
  edgeB: Int32Array
  edgeLen: Float64Array
  edgeMajor: Uint8Array
  /** 길마다 선 점 [x, y, ...]과 a 끝에서 점까지 누적 길이 */
  edgePts: Float64Array[]
  edgeCum: Float64Array[]
  /** 노드마다 붙은 길 번호 */
  adj: Int32Array[]
  entries: number[]
  /** 맵 중심 노드 (캐릭터가 생겨나는 곳) */
  center: number
  stores: WorldStore[]
  buildings: WorldBuilding[]
  /** 길 토막 격자 (가까운 길 찾기) */
  grid: Map<number, number[]>
  /** 맵 중심과 길로 이어진 길이면 1 (캐릭터가 갈 수 있는 길) */
  mainEdge: Uint8Array
  /** 건물 벽 (가게 건물 포함)과 격자 */
  walls: Wall[]
  wallGrid: Map<number, number[]>
  /** 걸어 다니는 칸 지도 (몬스터·병력·캐릭터 자동 이동) */
  nav: Nav
}

/** 길에서 이보다 먼 건물은 타워·병영으로 쓰지 않는다 */
export const ACCESS_MAX_M = 150
/** 가게는 길과 떨어져 있어도 쓴다 (캐릭터는 가게 가까이에서 점령한다). 이보다 멀면 뺀다 */
export const STORE_ACCESS_MAX_M = 400
const GRID_M = 50
const SIZE_RANK: Record<StoreKind, number> = { small: 0, mid: 1, big: 2 }

const gridKey = (cx: number, cy: number) => (cx + 1000) * 4096 + (cy + 1000)

export function buildWorld(map: DefenseMap): World {
  const nodeCount = map.nodes.length / 2
  const nodeX = new Float64Array(nodeCount)
  const nodeY = new Float64Array(nodeCount)
  for (let i = 0; i < nodeCount; i++) {
    nodeX[i] = map.nodes[i * 2]
    nodeY[i] = map.nodes[i * 2 + 1]
  }
  const m = map.edges.length
  const edgeA = new Int32Array(m)
  const edgeB = new Int32Array(m)
  const edgeLen = new Float64Array(m)
  const edgeMajor = new Uint8Array(m)
  const edgePts: Float64Array[] = []
  const edgeCum: Float64Array[] = []
  const deg = new Int32Array(nodeCount)
  map.edges.forEach((e, i) => {
    edgeA[i] = e.a
    edgeB[i] = e.b
    edgeMajor[i] = isMajorRoad(e.highway) ? 1 : 0
    const pts = Float64Array.from(e.points)
    const cum = new Float64Array(pts.length / 2)
    for (let k = 1; k < cum.length; k++) {
      const dx = pts[k * 2] - pts[k * 2 - 2]
      const dy = pts[k * 2 + 1] - pts[k * 2 - 1]
      cum[k] = cum[k - 1] + Math.sqrt(dx * dx + dy * dy)
    }
    edgePts.push(pts)
    edgeCum.push(cum)
    edgeLen[i] = cum[cum.length - 1]
    deg[e.a]++
    deg[e.b]++
  })
  const adj: Int32Array[] = Array.from({ length: nodeCount }, (_, i) => new Int32Array(deg[i]))
  const fill = new Int32Array(nodeCount)
  for (let i = 0; i < m; i++) {
    adj[edgeA[i]][fill[edgeA[i]]++] = i
    adj[edgeB[i]][fill[edgeB[i]]++] = i
  }

  // 길 토막 격자
  const grid = new Map<number, number[]>()
  edgePts.forEach((pts, e) => {
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const x0 = Math.floor(Math.min(pts[k], pts[k + 2]) / GRID_M)
      const x1 = Math.floor(Math.max(pts[k], pts[k + 2]) / GRID_M)
      const y0 = Math.floor(Math.min(pts[k + 1], pts[k + 3]) / GRID_M)
      const y1 = Math.floor(Math.max(pts[k + 1], pts[k + 3]) / GRID_M)
      for (let cx = x0; cx <= x1; cx++)
        for (let cy = y0; cy <= y1; cy++) {
          const key = gridKey(cx, cy)
          let list = grid.get(key)
          if (!list) grid.set(key, (list = []))
          list.push(e, k / 2)
        }
    }
  })

  let center = -1
  let bestD = Infinity
  for (let i = 0; i < nodeCount; i++) {
    const d = nodeX[i] * nodeX[i] + nodeY[i] * nodeY[i]
    if (d < bestD && adj[i].length > 0) {
      bestD = d
      center = i
    }
  }

  const world: World = {
    map,
    nodeCount,
    nodeX,
    nodeY,
    edgeA,
    edgeB,
    edgeLen,
    edgeMajor,
    edgePts,
    edgeCum,
    adj,
    entries: map.entries.slice(),
    center,
    stores: [],
    buildings: [],
    grid,
    mainEdge: mainEdges(nodeCount, edgeA, edgeB, adj, center),
    walls: [],
    wallGrid: new Map(),
    nav: null as unknown as Nav,
  }
  const onMain = (e: number) => world.mainEdge[e] === 1
  // 몬스터가 나오는 외곽: 맵 중심과 길로 이어진 곳만 (따로 떨어진 길에서 나오면 갈 곳이 없어 웨이브가 끝나지 않는다)
  world.entries = world.entries.filter((v) => world.adj[v].some((e) => onMain(e)))
  world.stores = gameStores(world, onMain)
  for (let i = 0; i < map.buildings.length; i += 3) {
    const x = map.buildings[i]
    const y = map.buildings[i + 1]
    const near = nearestPos(world, x, y, ACCESS_MAX_M, onMain)
    // 윤곽이 없는 예전 지도(시뮬레이터 파일)는 가운데 점에 네모 건물을 둔다 (길은 덮지 않게)
    const ring = map.footprints ? map.footprints[i / 3] ?? null : squareOffRoad(world, x, y)
    if (ring && ring.length >= 6) addWall(world, ring)
    if (near) world.buildings.push({ x, y, height: map.buildings[i + 2], access: near.pos, ring: ring && ring.length >= 6 ? ring : null })
  }
  for (const s of map.stores) if (s.building && s.building.ring.length >= 6) addWall(world, s.building.ring)
  world.nav = buildNav(map.radiusM, SIM.nav.cell, SIM.nav.clearance, world.walls, world.edgePts)
  return world
}

/** 가운데 점 둘레 네모 (한 변 최대 14m, 길에서 3m 떨어지게). 너무 작으면 null */
function squareOffRoad(world: World, x: number, y: number): number[] | null {
  const near = nearestPos(world, x, y, 12)
  const half = near ? Math.min(7, (near.dist - 3) / 1.5) : 7
  if (half < 2) return null
  return [x - half, y - half, x + half, y - half, x + half, y + half, x - half, y + half]
}

export function addWall(world: World, ring: number[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let k = 0; k < ring.length; k += 2) {
    if (ring[k] < minX) minX = ring[k]
    if (ring[k] > maxX) maxX = ring[k]
    if (ring[k + 1] < minY) minY = ring[k + 1]
    if (ring[k + 1] > maxY) maxY = ring[k + 1]
  }
  const id = world.walls.length
  world.walls.push({ ring, minX, minY, maxX, maxY })
  for (let cx = Math.floor(minX / GRID_M); cx <= Math.floor(maxX / GRID_M); cx++)
    for (let cy = Math.floor(minY / GRID_M); cy <= Math.floor(maxY / GRID_M); cy++) {
      const key = gridKey(cx, cy)
      let list = world.wallGrid.get(key)
      if (!list) world.wallGrid.set(key, (list = []))
      list.push(id)
    }
}

/** 점이 윤곽 안인가 (짝홀 규칙) */
export function insideRing(ring: number[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]
    const yi = ring[i + 1]
    const xj = ring[j]
    const yj = ring[j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 점에서 윤곽 선까지 거리 (안이면 0) */
export function distToRing(ring: number[], x: number, y: number): number {
  if (insideRing(ring, x, y)) return 0
  let best = Infinity
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const d = distToSeg(x, y, ring[j], ring[j + 1], ring[i], ring[i + 1])
    if (d < best) best = d
  }
  return best
}

export function distToSeg(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const l2 = dx * dx + dy * dy
  let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const px = ax + dx * t - x
  const py = ay + dy * t - y
  return Math.sqrt(px * px + py * py)
}

/** (x, y)가 건물 벽 안인가 */
export function inWall(world: World, x: number, y: number): boolean {
  const list = world.wallGrid.get(gridKey(Math.floor(x / GRID_M), Math.floor(y / GRID_M)))
  if (!list) return false
  for (const id of list) {
    const w = world.walls[id]
    if (x < w.minX || x > w.maxX || y < w.minY || y > w.maxY) continue
    if (insideRing(w.ring, x, y)) return true
  }
  return false
}

/** 맵 중심 노드에서 길로 이어진 길들 (따로 떨어진 단지 안 길 등은 0) */
function mainEdges(nodeCount: number, edgeA: Int32Array, edgeB: Int32Array, adj: Int32Array[], center: number): Uint8Array {
  const out = new Uint8Array(edgeA.length)
  if (center < 0) return out
  const seen = new Uint8Array(nodeCount)
  const stack = [center]
  seen[center] = 1
  while (stack.length > 0) {
    const v = stack.pop()!
    for (const e of adj[v]) {
      out[e] = 1
      const w = edgeA[e] === v ? edgeB[e] : edgeA[e]
      if (!seen[w]) {
        seen[w] = 1
        stack.push(w)
      }
    }
  }
  return out
}

/**
 * 게임에 쓰는 가게: 상가정보가 있으면 상가정보, 없으면 OSM (카카오는 저장할 수 없어 안 쓴다).
 * 한 건물에 가게가 여럿이면 가장 큰 것 하나만.
 */
function gameStores(world: World, onMain: (e: number) => boolean): WorldStore[] {
  const all = world.map.stores
  const source = all.some((s) => s.source === 'sbiz') ? 'sbiz' : 'osm'
  const byBuilding = new Map<string, WorldStore>()
  const loose: WorldStore[] = []
  for (const s of all) {
    if (s.source !== source) continue
    // 몬스터가 때리러 오는 곳: 캐릭터가 갈 수 있는 길 중 가장 가까운 점
    const near = nearestPos(world, s.x, s.y, STORE_ACCESS_MAX_M, onMain)
    if (!near) continue
    const store: WorldStore = { kind: s.kind, name: s.name, x: s.x, y: s.y, building: s.building, access: near.pos }
    if (!s.building) {
      loose.push(store)
      continue
    }
    const key = `${s.building.ring[0]},${s.building.ring[1]},${s.building.ring.length}`
    const had = byBuilding.get(key)
    if (!had || SIZE_RANK[store.kind] > SIZE_RANK[had.kind]) byBuilding.set(key, store)
  }
  return [...byBuilding.values(), ...loose]
}

/** (x, y)에서 가장 가까운 길 위 점. maxDist 안에 길이 없으면 null */
export function nearestPos(world: World, x: number, y: number, maxDist: number, ok?: (e: number) => boolean): { pos: Pos; dist: number; x: number; y: number } | null {
  let best: { pos: Pos; dist: number; x: number; y: number } | null = null
  let bestD2 = maxDist * maxDist
  const r = Math.ceil(maxDist / GRID_M)
  const cx = Math.floor(x / GRID_M)
  const cy = Math.floor(y / GRID_M)
  for (let gx = cx - r; gx <= cx + r; gx++)
    for (let gy = cy - r; gy <= cy + r; gy++) {
      const list = world.grid.get(gridKey(gx, gy))
      if (!list) continue
      for (let i = 0; i < list.length; i += 2) {
        const e = list[i]
        if (ok && !ok(e)) continue
        const k = list[i + 1]
        const pts = world.edgePts[e]
        const ax = pts[k * 2]
        const ay = pts[k * 2 + 1]
        const sx = pts[k * 2 + 2] - ax
        const sy = pts[k * 2 + 3] - ay
        const len2 = sx * sx + sy * sy
        let t = len2 > 0 ? ((x - ax) * sx + (y - ay) * sy) / len2 : 0
        t = t < 0 ? 0 : t > 1 ? 1 : t
        const qx = ax + sx * t
        const qy = ay + sy * t
        const d2 = (x - qx) * (x - qx) + (y - qy) * (y - qy)
        if (d2 < bestD2 || (d2 === bestD2 && best && e < best.pos.e)) {
          bestD2 = d2
          const cum = world.edgeCum[e]
          best = { pos: { e, o: cum[k] + (cum[k + 1] - cum[k]) * t }, dist: Math.sqrt(d2), x: qx, y: qy }
        }
      }
    }
  return best
}

/** 길 위 점의 좌표 */
export function posXY(world: World, e: number, o: number, out: { x: number; y: number }) {
  const cum = world.edgeCum[e]
  const pts = world.edgePts[e]
  let lo = 0
  let hi = cum.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= o) lo = mid
    else hi = mid
  }
  const seg = cum[hi] - cum[lo]
  const t = seg > 0 ? (o - cum[lo]) / seg : 0
  out.x = pts[lo * 2] + (pts[hi * 2] - pts[lo * 2]) * t
  out.y = pts[lo * 2 + 1] + (pts[hi * 2 + 1] - pts[lo * 2 + 1]) * t
}

/** 길 위 점에서 길 방향 (단위 벡터) */
export function edgeDir(world: World, e: number, o: number): { dx: number; dy: number } {
  const cum = world.edgeCum[e]
  const pts = world.edgePts[e]
  let k = 0
  while (k + 2 < cum.length && cum[k + 1] < o) k++
  const dx = pts[k * 2 + 2] - pts[k * 2]
  const dy = pts[k * 2 + 3] - pts[k * 2 + 1]
  const l = Math.sqrt(dx * dx + dy * dy) || 1
  return { dx: dx / l, dy: dy / l }
}

/** 노드에서 길 e로 나가는 방향 (단위 벡터) */
export function leaveDir(world: World, e: number, node: number): { dx: number; dy: number } {
  const pts = world.edgePts[e]
  const n = pts.length
  let dx: number
  let dy: number
  if (world.edgeA[e] === node) {
    dx = pts[2] - pts[0]
    dy = pts[3] - pts[1]
  } else {
    dx = pts[n - 4] - pts[n - 2]
    dy = pts[n - 3] - pts[n - 1]
  }
  const l = Math.sqrt(dx * dx + dy * dy) || 1
  return { dx: dx / l, dy: dy / l }
}
