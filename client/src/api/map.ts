import type { DefenseMap, LatLng, MapRegion, RoadCheck, RoadTile, SceneryTile, TerrainTile } from '@udongdi/shared/types'
import { API_BASE_URL } from './http'

/**
 * 타일 주소에 붙이는 판. 휴대폰에 예전 방식(하루 보관)으로 저장된 타일을 쓰지 않게 바꿀 때 올린다.
 * (지금 서버는 매번 바뀌었는지 묻게 해서, 타일을 다시 만들어도 이 값을 올릴 필요는 없다)
 */
const TILE_URL_VERSION = 2

/** 데이터가 없는 칸(바다·산 등)은 null */
async function getTile<T>(key: string, layer: 'roads' | 'scenery'): Promise<T | null> {
  const res = await fetch(`${API_BASE_URL}/map/tiles/${key}/${layer}?v=${TILE_URL_VERSION}${layer === 'scenery' ? '&kinds=1' : ''}`)
  if (res.status === 204) return null
  if (!res.ok) throw new Error(`타일 ${key} ${layer}: HTTP ${res.status}`)
  return (await res.json()) as T
}

export const fetchRoadTile = (key: string) => getTile<RoadTile>(key, 'roads')
export const fetchSceneryTile = (key: string) => getTile<SceneryTile>(key, 'scenery')

/** 타일 한 칸의 땅 높이 격자 */
export async function fetchTerrainTile(key: string): Promise<TerrainTile> {
  const res = await fetch(`${API_BASE_URL}/map/terrain/${key}?v=${TILE_URL_VERSION}&smooth=1`)
  if (!res.ok) throw new Error(`타일 ${key} 지형: HTTP ${res.status}`)
  return (await res.json()) as TerrainTile
}

/** 맵 중심으로 고른 곳 확인: 가장 가까운 (본토와 이어진) 길, 없으면 이유 */
export async function fetchSpotCheck(at: LatLng): Promise<RoadCheck> {
  const res = await fetch(`${API_BASE_URL}/map/snap?lat=${at.lat}&lng=${at.lng}`)
  if (!res.ok) throw new Error(`길 찾기: HTTP ${res.status}`)
  return (await res.json()) as RoadCheck
}

/** 지도를 보여 주고 다닐 수 있는 대한민국 영역. 서버에 정보가 없으면 null */
export async function fetchRegion(): Promise<MapRegion | null> {
  const res = await fetch(`${API_BASE_URL}/map/region?v=${TILE_URL_VERSION}`)
  if (!res.ok) throw new Error(`영역: HTTP ${res.status}`)
  return (await res.json()) as MapRegion | null
}

/** 1단계 지도 검증: 맵 중심 반경 안의 막기용 도로 그래프와 가게 (카카오·OSM). 처음이면 서버가 몇 초 걸린다 */
export async function fetchDefenseMap(at: LatLng, opts: { kakao?: boolean } = {}): Promise<DefenseMap> {
  const res = await fetch(`${API_BASE_URL}/map/defense?lat=${at.lat}&lng=${at.lng}${opts.kakao === false ? '&kakao=0' : ''}`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ?? `막기 그래프: HTTP ${res.status}`)
  }
  return (await res.json()) as DefenseMap
}
