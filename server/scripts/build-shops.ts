/**
 * OSM 원본(.osm.pbf)에서 편의점·마트·대형마트만 뽑아 server/seed/osm-shops.json.gz로 둔다 (git으로 서버에 올린다) (1단계: 카카오 가게 데이터와 비교용).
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
import { classifyOsm, OSM_SHOPS_FILE, type OsmShopRow } from '../src/features/defense/stores'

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
const TAGS = ['shop', 'name']

type Item =
  | { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
  | { type: 'way'; id: number; refs: number[]; tags?: Record<string, string> }
  | { type: 'relation'; id: number }

const stream = (withTags: Record<string, boolean | string[]>) => createOSMStream(PBF, { withTags, withInfo: false }) as AsyncGenerator<Item>
const isShop = (tags?: Record<string, string>) => tags?.shop === 'convenience' || tags?.shop === 'supermarket' || tags?.shop === 'wholesale'

const t0 = Date.now()
const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${msg}`)
log(`원본: ${PBF}`)

// 1) 가게 윤곽이 쓰는 노드
const needed = new Set<number>()
for await (const it of stream({ node: false, way: TAGS, relation: false })) {
  if (it.type === 'relation') break
  if (it.type === 'way' && isShop(it.tags)) for (const r of it.refs) needed.add(r)
}
log(`가게 윤곽 노드 ${needed.size}개`)

// 2) 노드 좌표와 가게 점, 그다음 가게 윤곽
const coords = new Map<number, [number, number]>()
const rows: OsmShopRow[] = []
const push = (tags: Record<string, string>, lat: number, lng: number, area: number) => {
  const kind = classifyOsm(tags, area)
  if (kind) rows.push([kind, Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6, tags.name ?? '', tags.shop])
}
for await (const it of stream({ node: TAGS, way: TAGS, relation: false })) {
  if (it.type === 'relation') break
  if (it.type === 'node') {
    if (needed.has(it.id)) coords.set(it.id, [it.lat, it.lon])
    if (isShop(it.tags)) push(it.tags!, it.lat, it.lon, 0)
  } else if (it.type === 'way' && isShop(it.tags)) {
    const pts = it.refs.map((r) => coords.get(r)).filter((p): p is [number, number] => !!p)
    if (pts.length < 3) continue
    // 가운데 점과 넓이 (작은 범위라 평면으로 본다)
    const [lat0, lng0] = pts[0]
    const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180)
    const ky = 111_320
    let area = 0
    let lat = 0
    let lng = 0
    for (let i = 0; i < pts.length; i++) {
      const [ay, ax] = pts[i]
      const [by, bx] = pts[(i + 1) % pts.length]
      area += (ax - lng0) * kx * ((by - lat0) * ky) - (bx - lng0) * kx * ((ay - lat0) * ky)
      lat += ay
      lng += ax
    }
    push(it.tags!, lat / pts.length, lng / pts.length, Math.abs(area) / 2)
  }
}

await mkdir(dirname(OSM_SHOPS_FILE), { recursive: true })
await writeFile(OSM_SHOPS_FILE, gzipSync(JSON.stringify(rows)))
const count = (k: string) => rows.filter((r) => r[0] === k).length
log(`완료: ${OSM_SHOPS_FILE} — 편의점 ${count('small')}, 마트 ${count('mid')}, 대형마트 ${count('big')}`)
