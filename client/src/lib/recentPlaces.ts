import AsyncStorage from '@react-native-async-storage/async-storage'
import type { LatLng } from '@udongdi/shared/types'

/**
 * 최근에 맵 중심으로 고르거나 검색한 곳. 기기에만 저장한다 (검색 창을 열면 바로 보여 준다).
 */
const KEY = 'udongdi.recentPlaces.v1'
const MAX = 12

export interface RecentPlace {
  name: string
  address?: string
  latLng: LatLng
}

let cached: RecentPlace[] | null = null

/** 같은 이름이 거의 같은 자리(약 20m 안)에 있으면 같은 곳으로 본다 */
const same = (a: RecentPlace, b: RecentPlace) =>
  a.name === b.name && Math.abs(a.latLng.lat - b.latLng.lat) < 0.0002 && Math.abs(a.latLng.lng - b.latLng.lng) < 0.0002

export async function loadRecentPlaces(): Promise<RecentPlace[]> {
  if (cached) return cached
  try {
    const raw = await AsyncStorage.getItem(KEY)
    const saved = raw ? (JSON.parse(raw) as RecentPlace[]) : []
    cached = Array.isArray(saved) ? saved.filter((p) => p && typeof p.name === 'string' && p.latLng) : []
  } catch {
    cached = []
  }
  return cached
}

async function save(list: RecentPlace[]) {
  cached = list
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // 저장 실패는 무시 (이번 실행 동안은 기억한다)
  }
  return list
}

/** 맨 앞에 넣는다. 이미 있으면 앞으로 옮긴다 */
export async function addRecentPlace(place: RecentPlace) {
  const entry: RecentPlace = { name: place.name, address: place.address, latLng: place.latLng }
  const list = await loadRecentPlaces()
  return save([entry, ...list.filter((p) => !same(p, entry))].slice(0, MAX))
}

export async function removeRecentPlace(place: RecentPlace) {
  const list = await loadRecentPlaces()
  return save(list.filter((p) => !same(p, place)))
}
