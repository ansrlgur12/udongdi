import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { DATA_DIR } from '../../common/paths'
import type { DefenseMap, DefenseStore, LatLng, NodeId, SceneryTile, StoreKind, Vec2 } from '@udongdi/shared/types'
import { DEFENSE_RADIUS_M } from '@udongdi/shared/config'
import { parseTileKey, project, tileFlatToLocal, tilesAround } from '@udongdi/shared/geo'
import { HttpError } from '../../common/http-error'
import { assertTilesReady, latLngInRegion, readTileGz } from '../map/tile-store'
import { readRoadTiles } from '../road/area'
import { buildDefenseGraph } from './defense-graph'
import { dropParking } from './parking'
import { fileStores, kakaoStores, type StoreSpot } from './stores'

/** 가게 좌표에서 이보다 먼 건물에는 붙이지 않는다 */
const BUILDING_SNAP_M = 30
/**
 * 마트를 붙인 건물 바닥 넓이가 이 이상이면 대형마트 (이름·업종은 안 본다).
 * 법의 대형마트 기준(매장면적 3,000㎡)에 맞췄다. 편의점은 넓이와 상관없이 편의점
 */
export const BIG_MART_AREA_M2 = 3000
/**
 * 같은 동네를 다시 열 때 길·건물·OSM 가게는 서버 메모리에 잠깐 들고 있는다 (6시간).
 * 카카오 로컬 API 결과는 저장·캐싱이 허용되지 않아(실시간 호출만) 여기에 넣지 않고 매번 새로 부른다.
 */
const CACHE_MS = 6 * 60 * 60 * 1000
const CACHE_SIZE = 20

interface AreaBase {
  graph: ReturnType<typeof buildDefenseGraph>
  notes: string[]
  buildings: Building[]
  /** 담·울타리 (파일이 없으면 null) */
  barriers: Array<[number, number[]]> | null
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

/**
 * 담·울타리 (scripts/build-barriers.ts가 만든 칸별 파일). 반경 안에 점이 하나라도 있는 선만.
 * 폴더가 아예 없으면 null (아직 안 만듦)
 */
async function readBarriers(keys: string[], origin: LatLng, radius: number): Promise<Array<[number, number[]]> | null> {
  const dir = path.join(DATA_DIR, 'barriers')
  if (!existsSync(dir)) return null
  const out: Array<[number, number[]]> = []
  const r2 = (radius + 20) * (radius + 20)
  await Promise.all(
    keys.map(async (key) => {
      const [row, col] = parseTileKey(key)
      let lines: Array<[number, number[]]>
      try {
        lines = JSON.parse(gunzipSync(await readFile(path.join(dir, String(row), `${col}.json.gz`))).toString('utf8')) as Array<[number, number[]]>
      } catch {
        return
      }
      for (const [h, flat] of lines) {
        const pts = tileFlatToLocal(flat, row, col, origin).map((v) => Math.round(v * 10) / 10)
        let inside = false
        for (let k = 0; k + 1 < pts.length && !inside; k += 2) inside = pts[k] * pts[k] + pts[k + 1] * pts[k + 1] <= r2
        if (inside) out.push([h, pts])
      }
    }),
  )
  return out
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
/** 닫힌 윤곽 [x, y, ...] 넓이 (㎡) */
export function ringArea(ring: number[]): number {
  let a = 0
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]
  return Math.abs(a) / 2
}

/** 편의점은 그대로, 마트는 붙인 건물 넓이로 마트/대형마트. 건물이 없으면 마트 */
export function sizeByBuilding(kind: StoreKind, building: DefenseStore['building']): StoreKind {
  if (kind === 'small') return 'small'
  return building && ringArea(building.ring) >= BIG_MART_AREA_M2 ? 'big' : 'mid'
}

function toStore(s: StoreSpot, center: LatLng, buildings: Building[]): DefenseStore {
  const p = project(s, center)
  const building = attachBuilding(buildings, p)
  return {
    source: s.source,
    kind: sizeByBuilding(s.kind, building),
    name: s.name,
    category: s.category,
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    building,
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
  const parking = await dropParking(segments)
  const graph = buildDefenseGraph(positions, parking?.kept ?? segments, radius)
  const buildings = await readBuildings(keys, center)
  const fromFile = async (source: 'osm' | 'sbiz') => (await fileStores(source, center, radius))?.map((s) => toStore(s, center, buildings)) ?? null
  const notes = [parking ? `주차장 안 길 ${parking.dropped}토막 뺌` : '주차장 길 파일이 없어요 (npm run osm:shops -w server)']
  const barriers = await readBarriers(keys, center, radius)
  if (!barriers) notes.push('담·울타리 파일이 없어요 (npm run osm:barriers -w server)')
  const base: AreaBase = { graph, notes, buildings, barriers, osm: await fromFile('osm'), sbiz: await fromFile('sbiz') }
  cache.set(cacheKey, { at: Date.now(), base })
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return base
}

/**
 * 1단계 지도 검증용: 맵 중심 반경 DEFENSE_RADIUS_M 안의 막기용 도로 그래프와 가게 (카카오·OSM·상가정보, 비교용).
 */
export async function defenseMap(center: LatLng, opts: { kakao?: boolean } = {}): Promise<DefenseMap> {
  await assertTilesReady()
  if (!(await latLngInRegion(center))) throw new HttpError(404, '대한민국 밖은 맵으로 쓸 수 없습니다')
  const radius = DEFENSE_RADIUS_M
  const base = await areaBase(center, radius)

  const notes: string[] = [...base.notes]
  const stores: DefenseStore[] = []
  const key = opts.kakao === false ? undefined : process.env.KAKAO_REST_API_KEY
  if (opts.kakao === false) {
    // 시뮬레이터: 카카오는 저장할 수 없어서 게임에 안 쓴다
  } else if (key) {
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

  return { origin: center, radiusM: radius, ...base.graph, stores, ...plainBuildings(base.buildings, stores, radius), ...(base.barriers ? { barriers: base.barriers } : {}), notes }
}

/** 가게가 붙지 않은 반경 안 건물 [가운데 x, 가운데 y, 높이]와 같은 차례의 윤곽 */
function plainBuildings(buildings: Building[], stores: DefenseStore[], radius: number): { buildings: number[]; footprints: number[][] } {
  const used = new Set(stores.map((s) => s.building?.ring).filter((r) => r))
  const out: number[] = []
  const footprints: number[][] = []
  for (const b of buildings) {
    if (used.has(b.ring)) continue
    let x = 0
    let y = 0
    const n = b.ring.length / 2
    for (let k = 0; k < b.ring.length; k += 2) {
      x += b.ring[k]
      y += b.ring[k + 1]
    }
    x /= n
    y /= n
    if (x * x + y * y > radius * radius) continue
    out.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, b.height)
    footprints.push(b.ring)
  }
  return { buildings: out, footprints }
}
