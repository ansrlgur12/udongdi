/**
 * 국토지리정보원 수치표고모델(DEM, 5m)을 땅 높이 격자로 바꿔 둔다. 이 격자가 있는 칸은 공개 고도 타일(약 30m) 대신 쓴다.
 *
 *   npm run dem:import -w server -- <DEM 파일 폴더>                 # 좌표계는 파일에 든 것을 쓴다
 *   npm run dem:import -w server -- <DEM 파일 폴더> --srs EPSG:5186 # 파일에 좌표계가 없을 때 (중부원점 GRS80 등)
 *
 * 필요: GDAL 명령 (gdalbuildvrt, gdalinfo, gdalwarp). Ubuntu: apt install -y gdal-bin
 * 읽는 파일: .img .tif .tiff .asc .xyz .txt .dem (폴더 안 하위 폴더까지)
 * 결과: data/terrain/grid-dem/<행>/<열>.json  ({ n, heights }, 지도 타일 한 칸 0.01도를 DEM_GRID×DEM_GRID, 약 10m 간격)
 * DEM이 없는 점(바다·범위 밖)은 다듬은 공개 고도 값으로 채운다.
 * 도엽 몇 개씩 나눠 넣어도 된다: 이미 만든 칸은 예전 DEM 점(dem 표시)을 지키고 새 DEM 점만 더한다.
 * 그래서 원본은 넣은 뒤 지워도 된다
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { TILES_PER_DEG } from '@udongdi/shared/config'
import { DATA_DIR } from '../src/common/paths'
import { terrainTile } from '../src/features/map/terrain'

/** 칸 한 변 격자 점 수 (0.01도 ≈ 1.1km → 약 11m 간격) */
export const DEM_GRID = 101
const NODATA = -9999
const EXTS = new Set(['.img', '.tif', '.tiff', '.asc', '.xyz', '.txt', '.dem'])

const args = process.argv.slice(2)
const srsAt = args.indexOf('--srs')
const srs = srsAt >= 0 ? args[srsAt + 1] : undefined
const input = args.find((a, i) => !a.startsWith('--') && i !== srsAt + 1)
if (!input) {
  console.error('DEM 파일 폴더를 주세요: npm run dem:import -w server -- /root/dem')
  process.exit(1)
}

const t0 = Date.now()
const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${msg}`)
const run = (cmd: string, a: string[]) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28 })

try {
  run('gdalwarp', ['--version'])
} catch {
  console.error('GDAL이 없어요. 먼저: apt install -y gdal-bin')
  process.exit(1)
}

function listFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) out.push(...listFiles(p))
    else if (EXTS.has(path.extname(name).toLowerCase())) out.push(p)
  }
  return out
}

const files = listFiles(path.resolve(input))
if (files.length === 0) {
  console.error(`DEM 파일이 없어요: ${input} (${[...EXTS].join(' ')})`)
  process.exit(1)
}
log(`DEM 파일 ${files.length}개`)

const work = path.join(tmpdir(), `udongdi-dem-${process.pid}`)
mkdirSync(work, { recursive: true })
const vrt = path.join(work, 'all.vrt')
const listFile = path.join(work, 'files.txt')
writeFileSync(listFile, files.join('\n'))
run('gdalbuildvrt', [...(srs ? ['-a_srs', srs] : []), '-input_file_list', listFile, vrt])

// 범위 (경위도)
const info = JSON.parse(run('gdalinfo', ['-json', vrt])) as { wgs84Extent?: { coordinates: number[][][] } }
const ring = info.wgs84Extent?.coordinates[0]
if (!ring) {
  console.error('좌표계를 알 수 없어요. --srs EPSG:5186 처럼 좌표계를 주세요 (국토지리정보원 DEM은 보통 EPSG:5186 또는 5179)')
  process.exit(1)
}
const lngs = ring.map((p) => p[0])
const lats = ring.map((p) => p[1])
const row0 = Math.floor(Math.min(...lats) * TILES_PER_DEG)
const row1 = Math.floor(Math.max(...lats) * TILES_PER_DEG)
const col0 = Math.floor(Math.min(...lngs) * TILES_PER_DEG)
const col1 = Math.floor(Math.max(...lngs) * TILES_PER_DEG)
log(`범위: 위도 ${Math.min(...lats).toFixed(4)}~${Math.max(...lats).toFixed(4)}, 경도 ${Math.min(...lngs).toFixed(4)}~${Math.max(...lngs).toFixed(4)} → 칸 ${(row1 - row0 + 1) * (col1 - col0 + 1)}개`)

/** 공개 고도(다듬은 것) 격자에서 (fx, fy) 0~1 지점 */
function sampleGrid(g: { n: number; heights: number[] }, fx: number, fy: number) {
  const gx = fx * (g.n - 1)
  const gy = fy * (g.n - 1)
  const x0 = Math.min(g.n - 2, Math.floor(gx))
  const y0 = Math.min(g.n - 2, Math.floor(gy))
  const tx = gx - x0
  const ty = gy - y0
  const h = (i: number, j: number) => g.heights[j * g.n + i]
  return (h(x0, y0) * (1 - tx) + h(x0 + 1, y0) * tx) * (1 - ty) + (h(x0, y0 + 1) * (1 - tx) + h(x0 + 1, y0 + 1) * tx) * ty
}

type DemTile = { n: number; heights: number[]; dem?: string }

const OUT = path.join(DATA_DIR, 'terrain', 'grid-dem')
const n = DEM_GRID
const d = 1 / TILES_PER_DEG / (n - 1)
const bil = path.join(work, 'tile.bil')
let written = 0
for (let row = row0; row <= row1; row++) {
  for (let col = col0; col <= col1; col++) {
    // 픽셀 가운데가 격자 점에 오게 반 칸씩 넓힌다
    const west = col / TILES_PER_DEG - d / 2
    const south = row / TILES_PER_DEG - d / 2
    const east = (col + 1) / TILES_PER_DEG + d / 2
    const north = (row + 1) / TILES_PER_DEG + d / 2
    run('gdalwarp', [
      '-q', '-overwrite', '-t_srs', 'EPSG:4326', '-te', String(west), String(south), String(east), String(north),
      '-ts', String(n), String(n), '-r', 'average', '-ot', 'Float32', '-of', 'ENVI', '-dstnodata', String(NODATA), vrt, bil,
    ])
    const buf = readFileSync(bil)
    const values = new Float32Array(buf.buffer, buf.byteOffset, n * n)
    let have = 0
    for (const v of values) if (v > -500) have++
    if (have === 0) continue
    const key = `${row}_${col}`
    const dir = path.join(OUT, String(row))
    const file = path.join(dir, `${col}.json`)
    // 앞서 넣은 도엽이 이 칸 일부를 채웠으면 그 점은 지킨다
    let prev: DemTile | null = null
    try {
      const got = JSON.parse(readFileSync(file, 'utf8')) as DemTile
      if (got.n === n && got.dem) prev = got
    } catch {
      // 처음 만드는 칸
    }
    const prevDem = prev?.dem ? Buffer.from(prev.dem, 'base64') : null
    const fallback = have < n * n ? await terrainTile(key, true) : null
    const heights: number[] = []
    /** DEM에서 온 점 (1비트씩) */
    const dem = Buffer.alloc(Math.ceil((n * n) / 8))
    // 파일은 북쪽 줄부터, 격자는 남쪽 줄부터
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const k = i * n + j
        const v = values[(n - 1 - i) * n + j]
        let h: number
        if (v > -500) {
          h = v * 10
          dem[k >> 3] |= 1 << (k & 7)
        } else if (prevDem && prevDem[k >> 3] & (1 << (k & 7))) {
          h = prev!.heights[k]
          dem[k >> 3] |= 1 << (k & 7)
        } else h = sampleGrid(fallback!, j / (n - 1), i / (n - 1))
        heights.push(Math.round(Math.max(0, h)))
      }
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify({ n, heights, dem: dem.toString('base64') }))
    written++
    if (written % 20 === 0) log(`칸 ${written}개 만듦`)
  }
}
rmSync(work, { recursive: true, force: true })
log(`완료: 칸 ${written}개 → ${OUT}`)
