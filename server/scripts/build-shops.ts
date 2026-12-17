/**
 * OSM 원본(.osm.pbf)에서 편의점·마트만 뽑아 server/seed/osm-shops.json.gz로,
 * 주차장 안 길(몬스터 길에서 뺄 것)을 server/seed/osm-parking.json.gz로 둔다 (git으로 서버에 올린다) (1단계: 카카오 가게 데이터와 비교용).
 * 원본은 직좌우 서버가 받아 둔 것을 같이 쓴다 (MAP_DATA_DIR/south-korea-latest.osm.pbf).
 *
 *   npm run osm:shops -w server                 # MAP_DATA_DIR(직좌우 data), 없으면 server/data의 원본
 *   npm run osm:shops -w server -- <원본 경로>
 *
 * 가게는 점(node)으로도, 건물 윤곽(way)으로도 그려져 있다. 윤곽이면 가운데 점과 넓이를 쓴다.
 * 원본이 node → way 순서라 두 번 읽는다: 1) 가게 윤곽이 쓰는 노드 id 모으기 2) 노드 좌표·가게 점 → 가게 윤곽
 */
import { access, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { createOSMStream } from 'osm-pbf-parser-node'
import { DATA_DIR, MAP_DATA_DIR } from '../src/common/paths'
import { dirname } from 'node:path'
import { classifyOsm, OSM_PARKING_FILE, OSM_SHOPS_FILE, type ShopRow } from '../src/features/defense/stores'

const PBF_NAME = 'south-korea-latest.osm.pbf'
/** 원본: 인자로 준 경로, 없으면 MAP_DATA_DIR(직좌우 data), 거기도 없으면 server/data */
async function findPbf(): Promise<string> {
  if (process.argv[2]) return process.argv[2]
  for (const dir of [MAP_DATA_DIR, DATA_DIR]) {
    const p = path.join(dir, PBF_NAME)
    try {
      await access(p)
      return p
    } catch {
      // 다음 후보
    }
  }
  throw new Error(`OSM 원본(${PBF_NAME})이 없습니다. npm run osm:download -w server 로 먼저 받아 주세요`)
}
const PBF = await findPbf()
const TAGS = ['shop', 'name', 'highway', 'service', 'amenity', 'parking']

type Item =
  | { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
  | { type: 'way'; id: number; refs: number[]; tags?: Record<string, string> }
  | { type: 'relation'; id: number }

const stream = (withTags: Record<string, boolean | string[]>) => createOSMStream(PBF, { withTags, withInfo: false }) as AsyncGenerator<Item>
const isParkingArea = (tags?: Record<string, string>) => tags?.amenity === 'parking' && tags.parking !== 'underground' && tags.parking !== 'multi-storey'
/** 이 service 길은 주차장·드라이브스루 안 길이라 몬스터 길에서 뺀다 */
const AISLE_SERVICES = new Set(['parking_aisle', 'drive-through'])

interface Lot {
  pts: Array<[number, number]>
  minLat: number
  minLng: number
  maxLat: number
  maxLng: number
}
function toLot(pts: Array<[number, number]>): Lot {
  const lats = pts.map((p) => p[0])
  const lngs = pts.map((p) => p[1])
  return { pts, minLat: Math.min(...lats), maxLat: Math.max(...lats), minLng: Math.min(...lngs), maxLng: Math.max(...lngs) }
}
function insidePts(pts: Array<[number, number]>, lat: number, lng: number): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i]
    const [yj, xj] = pts[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
const isShop = (tags?: Record<string, string>) => tags?.shop === 'convenience' || tags?.shop === 'supermarket' || tags?.shop === 'wholesale'

const t0 = Date.now()
const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${msg}`)
log(`원본: ${PBF}`)

// 1) 가게 윤곽·주차장 윤곽·service 길이 쓰는 노드
const needed = new Set<number>()
for await (const it of stream({ node: false, way: TAGS, relation: false })) {
  if (it.type === 'relation') break
  if (it.type === 'way' && (isShop(it.tags) || isParkingArea(it.tags) || it.tags?.highway === 'service')) for (const r of it.refs) needed.add(r)
}
log(`가게·주차장 노드 ${needed.size}개`)

// 2) 노드 좌표와 가게 점, 그다음 가게 윤곽·주차장 윤곽·service 길
const coords = new Map<number, [number, number]>()
const rows: ShopRow[] = []
const push = (tags: Record<string, string>, lat: number, lng: number) => {
  const kind = classifyOsm(tags)
  if (kind) rows.push([kind, Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6, tags.name ?? '', tags.shop])
}
const lots: Lot[] = []
const services: Array<{ refs: number[]; aisle: boolean }> = []
for await (const it of stream({ node: TAGS, way: TAGS, relation: false })) {
  if (it.type === 'relation') break
  if (it.type === 'node') {
    if (needed.has(it.id)) coords.set(it.id, [it.lat, it.lon])
    if (isShop(it.tags)) push(it.tags!, it.lat, it.lon)
    continue
  }
  if (it.type !== 'way') continue
  if (it.tags?.highway === 'service') services.push({ refs: it.refs, aisle: AISLE_SERVICES.has(it.tags.service ?? '') })
  const pts = it.refs.map((r) => coords.get(r)).filter((p): p is [number, number] => !!p)
  if (pts.length < 3) continue
  if (isParkingArea(it.tags)) lots.push(toLot(pts))
  if (isShop(it.tags)) {
    // 가운데 점
    let lat = 0
    let lng = 0
    for (const [y, x] of pts) {
      lat += y
      lng += x
    }
    push(it.tags!, lat / pts.length, lng / pts.length)
  }
}

await mkdir(dirname(OSM_SHOPS_FILE), { recursive: true })
await writeFile(OSM_SHOPS_FILE, gzipSync(JSON.stringify(rows)))
const count = (k: string) => rows.filter((r) => r[0] === k).length
log(`완료: ${OSM_SHOPS_FILE} — 편의점 ${count('small')}, 마트 ${count('mid')} (대형마트는 서버가 건물 넓이로 가른다)`)

// 3) 주차장 안 길: service=parking_aisle 등이거나, 가운데가 주차장 윤곽(amenity=parking) 안인 service 길 토막
const grid = new Map<string, Lot[]>()
const cell = (lat: number, lng: number) => `${Math.floor(lat * 100)},${Math.floor(lng * 100)}`
for (const lot of lots) {
  for (let r = Math.floor(lot.minLat * 100); r <= Math.floor(lot.maxLat * 100); r++)
    for (let c = Math.floor(lot.minLng * 100); c <= Math.floor(lot.maxLng * 100); c++) {
      const k = `${r},${c}`
      if (!grid.has(k)) grid.set(k, [])
      grid.get(k)!.push(lot)
    }
}
const inLot = (lat: number, lng: number) => (grid.get(cell(lat, lng)) ?? []).some((l) => lat >= l.minLat && lat <= l.maxLat && lng >= l.minLng && lng <= l.maxLng && insidePts(l.pts, lat, lng))
const parking: number[] = []
let byTag = 0
let byArea = 0
for (const w of services) {
  for (let i = 1; i < w.refs.length; i++) {
    const a = w.refs[i - 1]
    const b = w.refs[i]
    let drop = w.aisle
    if (!drop) {
      const pa = coords.get(a)
      const pb = coords.get(b)
      if (pa && pb) drop = inLot((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2)
      if (drop) byArea++
    } else byTag++
    if (drop) parking.push(a, b)
  }
}
await writeFile(OSM_PARKING_FILE, gzipSync(JSON.stringify(parking)))
log(`완료: ${OSM_PARKING_FILE} — 주차장 안 길 토막 ${parking.length / 2} (태그 ${byTag}, 주차장 윤곽 안 ${byArea}), 주차장 윤곽 ${lots.length}`)
