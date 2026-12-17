/**
 * 소상공인시장진흥공단 상가(상권)정보 CSV에서 편의점·마트·대형마트만 뽑아 server/seed/sbiz-shops.json.gz로 둔다 (git으로 서버에 올린다).
 * 받는 곳: 공공데이터포털 "소상공인시장진흥공단_상가(상권)정보" (data.go.kr/data/15083033). 서버는 data.go.kr에 못 가서 PC에서 만든다.
 *
 *   npm run sbiz:shops -w server -- <받은 zip 파일, 압축 푼 폴더, 또는 csv 파일>  (여러 개 줘도 된다)
 *
 * 시도별 CSV를 다 읽는다. 글자는 UTF-8이든 CP949(EUC-KR)든 알아서 읽는다.
 * 어떤 업종이 걸렸는지, 상호에 "마트"가 있는데 빠진 업종은 무엇인지 끝에 보여 준다 (분류 규칙 확인용).
 */
import { createReadStream } from 'node:fs'
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { gzipSync } from 'node:zlib'
import yauzl from 'yauzl'
import { classifySbiz, SBIZ_SHOPS_FILE, type ShopRow } from '../src/features/defense/stores'

const inputs = process.argv.slice(2)
if (inputs.length === 0) {
  console.error('받은 상가정보 zip 파일(또는 압축 푼 폴더, csv)의 경로를 주세요:\n  npm run sbiz:shops -w server -- C:\\Users\\...\\Downloads\\소상공인시장진흥공단_상가(상권)정보.zip')
  process.exit(1)
}

const t0 = Date.now()
const log = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${msg}`)

/** 한 줄을 칸으로 ("..." 안의 쉼표는 칸을 나누지 않는다) */
function splitCsv(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else quoted = false
      } else cur += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out
}

const rows: ShopRow[] = []
const seen = new Set<string>()
/** 걸린 업종 (소분류 | 표준산업분류) → 개수 */
const hitKinds = new Map<string, number>()
/** 상호에 마트·편의점이 있는데 빠진 업종 → 개수 */
const missKinds = new Map<string, number>()
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
let badCoord = 0
let total = 0

async function readCsv(stream: Readable, label: string) {
  let decoder: TextDecoder | null = null
  let rest = ''
  let col: Record<string, number> | null = null
  let pending = ''
  let count = 0
  const onLine = (raw: string) => {
    const line = pending ? `${pending}\n${raw}` : raw
    // 따옴표가 안 닫혔으면 다음 줄과 이어 붙인다
    if ((line.match(/"/g)?.length ?? 0) % 2 === 1) {
      pending = line
      return
    }
    pending = ''
    if (!line.trim()) return
    const f = splitCsv(line)
    if (!col) {
      col = {}
      f.forEach((name, i) => (col![name.replace(/^\uFEFF/, '').trim()] = i))
      for (const need of ['상호명', '경도', '위도']) if (col[need] === undefined) throw new Error(`${label}: "${need}" 칸이 없습니다 (머리줄: ${f.join(',')})`)
      return
    }
    total++
    count++
    const get = (name: string) => (col![name] === undefined ? '' : (f[col![name]] ?? '').trim())
    const name = [get('상호명'), get('지점명')].filter(Boolean).join(' ')
    const category = get('상권업종소분류명')
    const industry = get('표준산업분류명')
    const kind = classifySbiz({ category, industry, name })
    if (!kind) {
      if (/마트|편의점|슈퍼/.test(name)) bump(missKinds, `${category} | ${industry}`)
      return
    }
    const lng = Number(get('경도'))
    const lat = Number(get('위도'))
    if (!(lat > 33 && lat < 39 && lng > 124 && lng < 132)) {
      badCoord++
      return
    }
    const id = get('상가업소번호') || `${name}@${lat},${lng}`
    if (seen.has(id)) return
    seen.add(id)
    bump(hitKinds, `${category} | ${industry}`)
    rows.push([kind, Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6, name, category || industry])
  }
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    if (!decoder) {
      // 머리줄에 "상호명"이 UTF-8로 읽히면 UTF-8, 아니면 CP949
      const head = new TextDecoder('utf-8').decode(chunk.subarray(0, 4096))
      decoder = new TextDecoder(head.includes('상호명') ? 'utf-8' : 'euc-kr')
    }
    const text = rest + decoder.decode(chunk, { stream: true })
    const lines = text.split(/\r?\n/)
    rest = lines.pop() ?? ''
    for (const l of lines) onLine(l)
  }
  if (decoder) rest += decoder.decode()
  if (rest) onLine(rest)
  if (pending) onLine('')
  log(`${label}: ${count.toLocaleString()}줄 (${decoder?.encoding ?? '?'})`)
}

function readZip(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, decodeStrings: false }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('error', reject)
      zip.on('end', resolve)
      zip.on('entry', (entry: yauzl.Entry) => {
        // 압축 안 파일 이름이 CP949일 수 있다
        const raw = entry.fileName as unknown as Buffer
        const name = (entry.generalPurposeBitFlag & 0x800 ? new TextDecoder('utf-8') : new TextDecoder('euc-kr')).decode(raw)
        if (!/\.csv$/i.test(name)) return zip.readEntry()
        zip.openReadStream(entry, (e, s) => {
          if (e || !s) return reject(e)
          readCsv(s, name).then(() => zip.readEntry(), reject)
        })
      })
      zip.readEntry()
    })
  })
}

async function readInput(p: string) {
  const st = await stat(p)
  if (st.isDirectory()) {
    for (const f of (await readdir(p)).sort()) await readInput(path.join(p, f))
  } else if (/\.zip$/i.test(p)) {
    log(`압축 파일: ${p}`)
    await readZip(p)
  } else if (/\.csv$/i.test(p)) {
    await readCsv(createReadStream(p), path.basename(p))
  }
}

for (const p of inputs) await readInput(path.resolve(p))
if (total === 0) throw new Error('CSV를 한 줄도 못 읽었습니다. zip 파일이나 CSV가 든 폴더 경로를 확인해 주세요')

const top = (m: Map<string, number>, n: number) =>
  [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `  ${v.toLocaleString().padStart(7)}  ${k}`)
    .join('\n')
console.log(`\n걸린 업종 (소분류 | 표준산업분류):\n${top(hitKinds, 15)}`)
console.log(`\n상호에 마트·편의점·슈퍼가 있는데 뺀 업종 (많은 순):\n${top(missKinds, 15)}`)
const bigNames = new Map<string, number>()
for (const r of rows) if (r[0] === 'big') bump(bigNames, r[3].split(' ')[0])
console.log(`\n대형마트 상호 (많은 순):\n${top(bigNames, 15)}\n`)

await mkdir(path.dirname(SBIZ_SHOPS_FILE), { recursive: true })
await writeFile(SBIZ_SHOPS_FILE, gzipSync(JSON.stringify(rows)))
const count = (k: string) => rows.filter((r) => r[0] === k).length
log(`전체 ${total.toLocaleString()}줄, 좌표 이상 ${badCoord}`)
log(`완료: ${SBIZ_SHOPS_FILE} — 편의점 ${count('small')}, 마트 ${count('mid')}, 대형마트 ${count('big')}`)
