/**
 * 대한민국 OSM 원본(.osm.pbf)에서 담·울타리·옹벽(barrier=wall/fence/retaining_wall/city_wall/hedge)을 뽑아
 * 지도 타일 칸(0.01도)별 파일로 쪼개 둔다. 슈팅 모드에서 캐릭터·몬스터가 넘지 못하는 벽으로 세운다.
 *
 *   npm run osm:barriers -w server                 # 원본: MAP_DATA_DIR 또는 data의 south-korea-latest.osm.pbf
 *   npm run osm:barriers -w server -- <원본 경로>
 *
 * 결과: data/barriers/<행>/<열>.json.gz = Array<[높이(m), 선 [x, y, ...]]> (좌표는 지도 타일과 같은 타일 안 정수 좌표)
 * 지도 타일 폴더(직좌우와 같이 쓰는 MAP_DATA_DIR)는 건드리지 않고 우동디 data에만 쓴다.
 * 원본은 node → way 순서이고 노드 id가 오름차순이라는 점을 이용해 두 번 읽는다 (way → node). 몇 분 걸린다.
 */
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { createOSMStream } from 'osm-pbf-parser-node'
import { DATA_DIR, MAP_DATA_DIR } from '../src/common/paths'

const PBF =
  process.argv[2] ??
  [path.join(MAP_DATA_DIR, 'south-korea-latest.osm.pbf'), path.join(DATA_DIR, 'south-korea-latest.osm.pbf')].find((p) => existsSync(p)) ??
  path.join(DATA_DIR, 'south-korea-latest.osm.pbf')
const OUT = path.join(DATA_DIR, 'barriers')
const TMP = OUT + '.tmp'

/** 높이 태그가 없을 때 종류별 기본 높이 (m) */
export const BARRIER_HEIGHT: Record<string, number> = {
  wall: 2,
  fence: 1.6,
  retaining_wall: 2.2,
  city_wall: 4,
  hedge: 1.3,
}

const E7_PER_TILE = 100_000
const E7_PER_TILE_UNIT = 10
const MISSING = -2147483648

const t0 = Date.now()
const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${msg}`)

type Item = { type: 'node'; id: number; lat: number; lon: number } | { type: 'way'; id: number; refs: number[]; tags?: Record<string, string> } | { type: 'relation' }

function stream(withTags: { node?: boolean | string[]; way?: boolean | string[]; relation?: boolean | string[] }) {
  return createOSMStream(PBF, { withTags, withInfo: false }) as AsyncGenerator<Item>
}

if (!existsSync(PBF)) {
  console.error(`원본이 없어요: ${PBF}\n먼저 npm run osm:download -w server`)
  process.exit(1)
}
log(`원본: ${PBF}`)

// 1) way: 담·울타리
const ways: Array<{ h: number; refs: number[] }> = []
for await (const it of stream({ node: false, way: ['barrier', 'height', 'tunnel'], relation: false })) {
  if (it.type === 'relation') break
  if (it.type !== 'way') continue
  const kind = it.tags?.barrier
  if (!kind || !(kind in BARRIER_HEIGHT) || it.refs.length < 2) continue
  const tagged = Number.parseFloat(it.tags?.height ?? '')
  const h = tagged > 0 ? Math.min(6, Math.max(0.8, tagged)) : BARRIER_HEIGHT[kind]
  ways.push({ h, refs: it.refs })
}
log(`담·울타리 way ${ways.length}개`)

const needIds = (() => {
  const all: number[] = []
  for (const w of ways) for (const r of w.refs) all.push(r)
  const sorted = Float64Array.from(all).sort()
  let n = 0
  for (let i = 0; i < sorted.length; i++) if (i === 0 || sorted[i] !== sorted[i - 1]) sorted[n++] = sorted[i]
  return sorted.slice(0, n)
})()
log(`필요한 노드 ${needIds.length}개`)

// 2) node: 좌표
const latE7 = new Int32Array(needIds.length).fill(MISSING)
const lngE7 = new Int32Array(needIds.length).fill(MISSING)
{
  let p = 0
  for await (const it of stream({ node: false, way: false, relation: false })) {
    if (it.type !== 'node') break
    while (p < needIds.length && needIds[p] < it.id) p++
    if (p < needIds.length && needIds[p] === it.id) {
      latE7[p] = Math.round(it.lat * 1e7)
      lngE7[p] = Math.round(it.lon * 1e7)
    }
  }
}
log('노드 좌표 채움')

const indexOf = (id: number) => {
  let lo = 0
  let hi = needIds.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (needIds[mid] < id) lo = mid + 1
    else hi = mid
  }
  return needIds[lo] === id ? lo : -1
}

// 3) 칸별로: 구간 중점이 있는 칸에 이어지는 조각으로
const tiles = new Map<string, { row: number; col: number; lines: Array<[number, number[]]> }>()
const local = (out: number[], row: number, col: number, k: number) =>
  out.push(Math.round((lngE7[k] - col * E7_PER_TILE) / E7_PER_TILE_UNIT), Math.round((latE7[k] - row * E7_PER_TILE) / E7_PER_TILE_UNIT))
let pieces = 0
for (const w of ways) {
  let run: number[] | null = null
  let runKey = ''
  for (let i = 1; i < w.refs.length; i++) {
    const a = indexOf(w.refs[i - 1])
    const c = indexOf(w.refs[i])
    if (a < 0 || c < 0 || latE7[a] === MISSING || latE7[c] === MISSING) {
      run = null
      continue
    }
    const row = Math.floor((latE7[a] + latE7[c]) / 2 / E7_PER_TILE)
    const col = Math.floor((lngE7[a] + lngE7[c]) / 2 / E7_PER_TILE)
    const key = `${row}_${col}`
    if (!run || runKey !== key) {
      let t = tiles.get(key)
      if (!t) tiles.set(key, (t = { row, col, lines: [] }))
      run = []
      runKey = key
      local(run, row, col, a)
      t.lines.push([w.h, run])
      pieces++
    }
    local(run, row, col, c)
  }
}
log(`칸 ${tiles.size}개, 조각 ${pieces}개`)

await rm(TMP, { recursive: true, force: true })
let bytes = 0
for (const t of tiles.values()) {
  const dir = path.join(TMP, String(t.row))
  await mkdir(dir, { recursive: true })
  const gz = gzipSync(JSON.stringify(t.lines))
  bytes += gz.length
  await writeFile(path.join(dir, `${t.col}.json.gz`), gz)
}
await rm(OUT, { recursive: true, force: true })
const { rename } = await import('node:fs/promises')
await rename(TMP, OUT)
log(`완료: ${(bytes / 1e6).toFixed(1)}MB → ${OUT}`)
