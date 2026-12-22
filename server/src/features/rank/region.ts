import type { LatLng } from '@udongdi/shared/types'
import { fetchJson, USER_AGENT, waitNominatim } from '../place/place.service'

const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse'

interface NominatimAddress {
  quarter?: string
  suburb?: string
  neighbourhood?: string
  village?: string
  town?: string
  city_district?: string
  borough?: string
  city?: string
  county?: string
  province?: string
  state?: string
}

/**
 * 랭킹을 나누는 동네(행정동) 이름: OSM Nominatim 주소의 동(quarter/suburb)에 구·시를 붙인다. 예: "마포구 상암동".
 * OSM 데이터라 저장해도 된다 (카카오 결과는 쓰지 않는다)
 */
export async function lookupRegion(at: LatLng): Promise<string | null> {
  await waitNominatim()
  const params = new URLSearchParams({ lat: String(at.lat), lon: String(at.lng), format: 'jsonv2', zoom: '14', 'accept-language': 'ko', addressdetails: '1' })
  const r = (await fetchJson(`${NOMINATIM_REVERSE_URL}?${params}`, { 'User-Agent': USER_AGENT })) as { address?: NominatimAddress }
  return regionName(r.address ?? {})
}

export function regionName(a: NominatimAddress): string | null {
  const dong = a.quarter ?? a.suburb ?? a.village ?? a.neighbourhood ?? a.town
  if (!dong) return null
  const gu = a.city_district ?? a.borough ?? a.county ?? a.city
  return gu && gu !== dong ? `${gu} ${dong}` : dong
}
