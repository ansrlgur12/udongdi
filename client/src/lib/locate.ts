import * as Location from 'expo-location'
import type { LatLng } from '@udongdi/shared/types'

/** 이보다 오래된 마지막 위치는 쓰지 않는다 */
const LAST_KNOWN_MAX_AGE_MS = 2 * 60_000

/**
 * 휴대폰의 지금 위치. 최근에 알던 위치가 있으면 그것을 바로 쓴다 (위치 고르기가 빨리 뜨게).
 * 권한이 없거나 못 찾으면 사람이 읽을 수 있는 메시지로 에러를 던진다
 */
export async function currentLatLng(): Promise<LatLng> {
  const permission = await Location.requestForegroundPermissionsAsync()
  if (!permission.granted) throw new Error('위치 권한이 없어요. 지도를 움직이거나 검색으로 골라 주세요')
  const last = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }).catch(() => null)
  const pos = last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null))
  if (!pos) throw new Error('지금 위치를 찾지 못했어요. 지도를 움직이거나 검색으로 골라 주세요')
  return { lat: pos.coords.latitude, lng: pos.coords.longitude }
}
