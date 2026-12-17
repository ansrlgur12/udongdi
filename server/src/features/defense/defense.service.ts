import { gunzipSync } from 'node:zlib'
import type { DefenseMap, DefenseStore, LatLng, NodeId, SceneryTile, Vec2 } from '@udongdi/shared/types'
import { DEFENSE_RADIUS_M } from '@udongdi/shared/config'
import { parseTileKey, project, tileFlatToLocal, tilesAround } from '@udongdi/shared/geo'
import { HttpError } from '../../common/http-error'
import { assertTilesReady, latLngInRegion, readTileGz } from '../map/tile-store'
import { readRoadTiles } from '../road/area'
import { buildDefenseGraph } from './defense-graph'
import { kakaoStores, osmStores, type StoreSpot } from './stores'

/** 가게 좌표에서 이보다 먼 건물에는 붙이지 않는다 */
const BUILDING_SNAP_M = 30
/** 같은 동네를 다시 열 때 카카오를 다시 부르지 않게 잠깐 들고 있는다 (서버 메모리에만, 6시간) */
const CACHE_MS = 6 * 60 * 60 * 1000
const CACHE_SIZE = 20

const cache = new Map<string, { at: number; map: DefenseMap }>()

interface Building {
  height: number
  ring: number[]
  minX: number
  minY: number
  maxX: number
  maxY: number
}

async function readBuildings(keys: string[], origin: LatLng): Promise<Building[]> {
  const out: Building[] = []
  const gzs = await Promise.all(keys.map((k) => readTileGz(k, 'scenery')))
  gzs.forEach((gz, i) => {
    if (!gz) return
    const tile = JSON.parse(gunzipSync(gz).toString('utf8')) as SceneryTile
    const [row, col] = parseTileKey(keys[i])
    for (const [height, flat] of tile.buildings) {
      const ring = tileFlatToLocal(flat, row, col, origin).map((v) => Math.round(v * 10) / 10)
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (let k = 0; k < ring.length; k += 2) {
        minX = Math.min(minX, ring[k])
        maxX = Math.max(maxX, ring[k])
        minY = Math.min(minY, ring[k + 1])
        maxY = Math.max(maxY, ring[k + 1])
      }
      out.push({ height, ring, minX, minY, maxX, maxY })
    }
  })
  return out
}

function insideRing(ring: number[], x: number, y: number): boolean {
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

function distToRing(ring: number[], x: number, y: number): number {
  let best = Infinity
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j]
    const ay = ring[j + 1]
    const sx = ring[i] - ax
    const sy = ring[i + 1] - ay
    const len2 = sx * sx + sy * sy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / len2)) : 0
    best = Math.min(best, Math.hypot(x - (ax + sx * t), y - (ay + sy * t)))
  }
  return best
}

/** 가게 점이 들어 있는 건물, 없으면 BUILDING_SNAP_M 안의 가장 가까운 건물 */
export function attachBuilding(buildings: Building[], p: Vec2): DefenseStore['building'] {
  let near: Building | null = null
  let nearD = BUILDING_SNAP_M
  for (const b of buildings) {
    if (p.x < b.minX - BUILDING_SNAP_M || p.x > b.maxX + BUILDING_SNAP_M || p.y < b.minY - BUILDING_SNAP_M || p.y > b.maxY + BUILDING_SNAP_M) continue
    if (insideRing(b.ring, p.x, p.y)) return { height: b.height, ring: b.ring }
    const d = distToRing(b.ring, p.x, p.y)
    if (d < nearD) {
      nearD = d
      near = b
    }
  }
  return near ? { height: near.height, ring: near.ring } : null
}

/**
 * 1단계 지도 검증용: 맵 중심 반경 DEFENSE_RADIUS_M 안의 막기용 도로 그래프와 가게 (카카오·OSM 둘 다, 비교용).
 */
export async function defenseMap(center: LatLng): Promise<DefenseMap> {
  const cacheKey = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.map

  await assertTilesReady()
  if (!(await latLngInRegion(center))) throw new HttpError(404, '대한민국 밖은 맵으로 쓸 수 없습니다')
  const radius = DEFENSE_RADIUS_M
  const keys = tilesAround(center, radius + 100)

  const positions = new Map<NodeId, Vec2>()
  const segments: Array<[NodeId, NodeId, string]> = []
  await readRoadTiles(keys, center, positions, segments, new Set())
  const graph = buildDefenseGraph(positions, segments, radius)

  const notes: string[] = []
  const spots: StoreSpot[] = []
  const key = process.env.KAKAO_REST_API_KEY
  if (key) {
    try {
      const kakao = await kakaoStores(center, radius, key)
      spots.push(...kakao.stores)
      notes.push(`카카오 검색 ${kakao.calls}번 호출`)
    } catch (err) {
      notes.push(`카카오 가게 검색 실패: ${(err as Error).message}`)
    }
  } else {
    notes.push('서버에 KAKAO_REST_API_KEY가 없어 카카오 가게를 못 찾았어요')
  }
  const osm = await osmStores(center, radius)
  if (osm) spots.push(...osm)
  else notes.push('OSM 가게 파일이 없어요 (서버에서 npm run osm:shops -w server)')

  const buildings = await readBuildings(keys, center)
  const stores: DefenseStore[] = spots.map((s) => {
    const p = project(s, center)
    return {
      source: s.source,
      kind: s.kind,
      name: s.name,
      category: s.category,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      building: attachBuilding(buildings, p),
    }
  })

  const map: DefenseMap = { origin: center, radiusM: radius, ...graph, stores, notes }
  cache.set(cacheKey, { at: Date.now(), map })
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return map
}
