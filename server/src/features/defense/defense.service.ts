import { gunzipSync } from 'node:zlib'
import type { DefenseMap, DefenseStore, LatLng, NodeId, SceneryTile, Vec2 } from '@udongdi/shared/types'
import { DEFENSE_RADIUS_M } from '@udongdi/shared/config'
import { parseTileKey, project, tileFlatToLocal, tilesAround } from '@udongdi/shared/geo'
import { HttpError } from '../../common/http-error'
import { assertTilesReady, latLngInRegion, readTileGz } from '../map/tile-store'
import { readRoadTiles } from '../road/area'
import { buildDefenseGraph } from './defense-graph'
import { fileStores, kakaoStores, type StoreSpot } from './stores'

/** 가게 좌표에서 이보다 먼 건물에는 붙이지 않는다 */
const BUILDING_SNAP_M = 30
/**
 * 같은 동네를 다시 열 때 길·건물·OSM 가게는 서버 메모리에 잠깐 들고 있는다 (6시간).
 * 카카오 로컬 API 결과는 저장·캐싱이 허용되지 않아(실시간 호출만) 여기에 넣지 않고 매번 새로 부른다.
 */
const CACHE_MS = 6 * 60 * 60 * 1000
const CACHE_SIZE = 20

interface AreaBase {
  graph: ReturnType<typeof buildDefenseGraph>
  buildings: Building[]
  /** 파일에서 읽은 가게 (OSM, 상가정보). 파일이 없으면 null */
  osm: DefenseStore[] | null
  sbiz: DefenseStore[] | null
}

const cache = new Map<string, { at: number; base: AreaBase }>()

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
 * 1단계 지도 검증용: 맵 중심 반경 DEFENSE_RADIUS_M 안의 막기용 도로 그래프와 가게 (카카오·OSM·상가정보, 비교용).
 */
function toStore(s: StoreSpot, center: LatLng, buildings: Building[]): DefenseStore {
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
}

async function areaBase(center: LatLng, radius: number): Promise<AreaBase> {
  const cacheKey = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`
  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.base

  const keys = tilesAround(center, radius + 100)
  const positions = new Map<NodeId, Vec2>()
  const segments: Array<[NodeId, NodeId, string]> = []
  await readRoadTiles(keys, center, positions, segments, new Set())
  const graph = buildDefenseGraph(positions, segments, radius)
  const buildings = await readBuildings(keys, center)
  const fromFile = async (source: 'osm' | 'sbiz') => (await fileStores(source, center, radius))?.map((s) => toStore(s, center, buildings)) ?? null
  const base: AreaBase = { graph, buildings, osm: await fromFile('osm'), sbiz: await fromFile('sbiz') }
  cache.set(cacheKey, { at: Date.now(), base })
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return base
}

/**
 * 1단계 지도 검증용: 맵 중심 반경 DEFENSE_RADIUS_M 안의 막기용 도로 그래프와 가게 (카카오·OSM·상가정보, 비교용).
 */
export async function defenseMap(center: LatLng): Promise<DefenseMap> {
  await assertTilesReady()
  if (!(await latLngInRegion(center))) throw new HttpError(404, '대한민국 밖은 맵으로 쓸 수 없습니다')
  const radius = DEFENSE_RADIUS_M
  const base = await areaBase(center, radius)

  const notes: string[] = []
  const stores: DefenseStore[] = []
  const key = process.env.KAKAO_REST_API_KEY
  if (key) {
    try {
      const kakao = await kakaoStores(center, radius, key)
      stores.push(...kakao.stores.map((s) => toStore(s, center, base.buildings)))
      notes.push(`카카오 검색 ${kakao.calls}번 호출 (저장 안 함, 매번 새로 부름)`)
    } catch (err) {
      notes.push(`카카오 가게 검색 실패: ${(err as Error).message}`)
    }
  } else {
    notes.push('서버에 KAKAO_REST_API_KEY가 없어 카카오 가게를 못 찾았어요')
  }
  if (base.osm) stores.push(...base.osm)
  else notes.push('OSM 가게 파일이 없어요 (npm run osm:shops -w server)')
  if (base.sbiz) stores.push(...base.sbiz)
  else notes.push('상가정보 가게 파일이 없어요 (npm run sbiz:shops -w server)')

  return { origin: center, radiusM: radius, ...base.graph, stores, notes }
}
