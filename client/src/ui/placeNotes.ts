import type { Spot } from '../store/game'

/** 맵으로 쓸 수 없는 곳인지 (길이 없거나, 섬이거나, 대한민국 밖) */
export function roadBlocked(spot: Spot | null) {
  return !!spot && (spot.road === 'none' || spot.road === 'island' || spot.road === 'abroad')
}

/** 고른 곳 안내. bad면 고를 수 없다 */
export function roadNote(spot: Spot | null) {
  if (!spot) return null
  if (spot.road === 'checking') return { text: '근처 길을 확인하는 중…', bad: false }
  if (spot.road === 'none') return { text: '300m 안에 길이 없어요. 다른 곳을 골라 주세요', bad: true }
  if (spot.road === 'island') return { text: '육지와 길로 이어지지 않은 곳이에요 (다리 없는 섬, 제주도 등). 다른 곳을 골라 주세요', bad: true }
  if (spot.road === 'abroad') return { text: '대한민국 안에서만 할 수 있어요', bad: true }
  return null
}
