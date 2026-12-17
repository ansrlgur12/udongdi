import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { LatLng, StoreKind, StoreSource } from '@udongdi/shared/types'
import { DATA_DIR } from '../../common/paths'
import { fetchJson } from '../place/place.service'
import { distance, project } from '../road/geo'

/** 가게 하나 (건물에 붙이기 전). 좌표는 위경도 */
export interface StoreSpot {
  source: StoreSource
  kind: StoreKind
  name: string
  category: string
  lat: number
  lng: number
}

// ── 카카오 ───────────────────────────────────────────────────────

const CATEGORY_URL = 'https://dapi.kakao.com/v2/local/search/category.json'
const KEYWORD_URL = 'https://dapi.kakao.com/v2/local/search/keyword.json'
/** 카카오 로컬 검색은 한 번에 최대 15개씩 3쪽(45개)까지만 준다 */
const KAKAO_PAGE_SIZE = 15
const KAKAO_MAX_PAGES = 3
/** 결과가 45개를 넘는 칸은 4칸으로 나눠 다시 찾는다. 이보다 깊이는 나누지 않는다 (약 60m 칸) */
const KAKAO_MAX_DEPTH = 6

export interface KakaoPlace {
  id: string
  place_name: string
  category_name: string
  category_group_code: string
  x: string
  y: string
}

interface KakaoResponse {
  meta: { total_count: number; pageable_count: number; is_end: boolean }
  documents: KakaoPlace[]
}

/** [서쪽 경도, 남쪽 위도, 동쪽 경도, 북쪽 위도] */
type Rect = [number, number, number, number]

/** 카카오 장소를 가게 크기로. 가게가 아니면 null */
export function classifyKakao(p: Pick<KakaoPlace, 'category_name' | 'category_group_code'>): StoreKind | null {
  if (p.category_group_code === 'CS2') return 'small'
  if (p.category_name.includes('대형마트')) return 'big'
  if (p.category_group_code === 'MT1' || p.category_name.includes('슈퍼마켓')) return 'mid'
  return null
}

/** rect 안 장소를 다 찾는다. 45개가 넘으면 칸을 나눈다 */
async function kakaoRect(url: string, params: Record<string, string>, rect: Rect, key: string, depth: number, out: Map<string, KakaoPlace>, calls: { n: number }) {
  const query = (page: number) =>
    `${url}?${new URLSearchParams({ ...params, rect: rect.join(','), page: String(page), size: String(KAKAO_PAGE_SIZE) })}`
  calls.n++
  const first = (await fetchJson(query(1), { Authorization: `KakaoAK ${key}` })) as KakaoResponse
  if (first.meta.total_count > KAKAO_PAGE_SIZE * KAKAO_MAX_PAGES && depth < KAKAO_MAX_DEPTH) {
    const [w, s, e, n] = rect
    const mx = (w + e) / 2
    const my = (s + n) / 2
    for (const sub of [
      [w, s, mx, my],
      [mx, s, e, my],
      [w, my, mx, n],
      [mx, my, e, n],
    ] as Rect[]) {
      await kakaoRect(url, params, sub, key, depth + 1, out, calls)
    }
    return
  }
  for (const d of first.documents) out.set(d.id, d)
  let res = first
  for (let page = 2; !res.meta.is_end && page <= KAKAO_MAX_PAGES; page++) {
    calls.n++
    res = (await fetchJson(query(page), { Authorization: `KakaoAK ${key}` })) as KakaoResponse
    for (const d of res.documents) out.set(d.id, d)
  }
}

/** 반경 안 편의점(CS2)·대형마트(MT1) 분류와 "마트" 검색(동네 마트 보완)으로 가게를 찾는다 */
export async function kakaoStores(center: LatLng, radiusM: number, key: string): Promise<{ stores: StoreSpot[]; calls: number }> {
  const dLat = radiusM / 111_320
  const dLng = dLat / Math.cos((center.lat * Math.PI) / 180)
  const rect: Rect = [center.lng - dLng, center.lat - dLat, center.lng + dLng, center.lat + dLat]
  const found = new Map<string, KakaoPlace>()
  const calls = { n: 0 }
  await kakaoRect(CATEGORY_URL, { category_group_code: 'CS2' }, rect, key, 0, found, calls)
  await kakaoRect(CATEGORY_URL, { category_group_code: 'MT1' }, rect, key, 0, found, calls)
  await kakaoRect(KEYWORD_URL, { query: '마트' }, rect, key, 0, found, calls)
  const stores: StoreSpot[] = []
  for (const p of found.values()) {
    const kind = classifyKakao(p)
    if (!kind) continue
    const spot = { lat: Number(p.y), lng: Number(p.x) }
    if (distance({ x: 0, y: 0 }, project(spot, center)) > radiusM) continue
    stores.push({ source: 'kakao', kind, name: p.place_name, category: p.category_name, ...spot })
  }
  return { stores, calls: calls.n }
}

// ── 가게 파일 (OSM: scripts/build-shops.ts, 소상공인 상가정보: scripts/build-sbiz.ts) ──

/** [가게 크기, 위도, 경도, 이름, 분류] */
export type ShopRow = [StoreKind, number, number, string, string]

/**
 * 가게 파일. 저장소에 같이 올리는 server/seed (서버가 원본을 못 받아서 PC에서 만들어 git으로 올린다)를 쓰고,
 * server/data에 더 새 파일을 만들어 두었으면 그쪽을 먼저 쓴다
 */
const SEED_DIR = path.resolve(import.meta.dirname, '../../../seed')
export const SHOP_FILES = { osm: 'osm-shops.json.gz', sbiz: 'sbiz-shops.json.gz' } as const
export type ShopFileSource = keyof typeof SHOP_FILES
export const OSM_SHOPS_FILE = path.join(SEED_DIR, SHOP_FILES.osm)
export const SBIZ_SHOPS_FILE = path.join(SEED_DIR, SHOP_FILES.sbiz)

const loaded = new Map<ShopFileSource, ShopRow[] | null>()

async function loadShops(source: ShopFileSource): Promise<ShopRow[] | null> {
  if (loaded.has(source)) return loaded.get(source)!
  let rows: ShopRow[] | null = null
  for (const file of [path.join(DATA_DIR, SHOP_FILES[source]), path.join(SEED_DIR, SHOP_FILES[source])]) {
    try {
      rows = JSON.parse(gunzipSync(await readFile(file)).toString('utf8')) as ShopRow[]
      break
    } catch {
      // 다음 후보
    }
  }
  loaded.set(source, rows)
  return rows
}

/** 반경 안 가게 (파일에서). 파일이 없으면 null */
export async function fileStores(source: ShopFileSource, center: LatLng, radiusM: number): Promise<StoreSpot[] | null> {
  const rows = await loadShops(source)
  if (!rows) return null
  const dLat = radiusM / 111_320
  const out: StoreSpot[] = []
  for (const [kind, lat, lng, name, category] of rows) {
    if (Math.abs(lat - center.lat) > dLat) continue
    if (distance({ x: 0, y: 0 }, project({ lat, lng }, center)) > radiusM) continue
    out.push({ source, kind, name, category, lat, lng })
  }
  return out
}

/** 대형마트로 치는 이름 (OSM에는 매장 크기 정보가 드물어서). 같은 이름의 작은 매장은 뺀다 */
/** 하나로마트는 지점 대부분이 동네 슈퍼 크기라 이름으로 치지 않는다 (넓이 3,000㎡ 이상이면 대형마트) */
// 이름 앞에 다른 한글이 붙으면(케이마트, 오케이마트, 스카이마트) 이마트가 아니다
const BIG_NAME = /(^|[^가-힣])(이마트|홈플러스|롯데마트|코스트코|트레이더스|메가마트|빅마켓)/
const SMALL_SUFFIX = /에브리데이|익스프레스|슈퍼|편의점/

/** OSM 가게 태그를 가게 크기로. 가게가 아니면 null. areaM2: 가게가 건물로 그려져 있으면 그 넓이 */
export function classifyOsm(tags: Record<string, string>, areaM2: number): StoreKind | null {
  const shop = tags.shop
  const name = tags.name ?? ''
  // 이마트24는 편의점인데 supermarket으로 그려진 곳이 있다
  if (shop === 'convenience' || /이마트\s?24/.test(name)) return 'small'
  if (shop === 'wholesale') return 'big'
  if (shop === 'supermarket') {
    if (areaM2 >= 3000 || (BIG_NAME.test(name) && !SMALL_SUFFIX.test(name))) return 'big'
    return 'mid'
  }
  return null
}

/**
 * 소상공인 상가(상권)정보 한 줄을 가게 크기로. 가게가 아니면 null.
 * 업종 이름(상권업종소분류명, 표준산업분류명)으로 고른다. 매장 넓이가 없어서 대형마트는 업종 이름이나 상호로 가른다.
 */
export function classifySbiz(r: { category: string; industry: string; name: string }): StoreKind | null {
  const kinds = `${r.category} ${r.industry}`
  if (kinds.includes('편의점')) return 'small'
  // 이마트24가 슈퍼마켓으로 등록된 곳
  if (kinds.includes('슈퍼마켓') && /이마트\s?24/.test(r.name)) return 'small'
  if (/대형\s?마트|대형\s?종합\s?소매|창고형/.test(kinds)) return 'big'
  if (kinds.includes('슈퍼마켓')) return BIG_NAME.test(r.name) && !SMALL_SUFFIX.test(r.name) ? 'big' : 'mid'
  return null
}
