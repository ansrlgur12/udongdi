import type { AdRewardRequest, FinishRequest, FinishResult, ProfileView, RankBoard, RewardResult } from '@udongdi/shared/types'
import { getJson, postJson } from './http'

export function fetchProfile(playerId: string) {
  return getJson<ProfileView>(`/profile?playerId=${encodeURIComponent(playerId)}`)
}

export function attend(playerId: string) {
  return postJson<RewardResult>('/profile/attend', { playerId })
}

export function claimMission(playerId: string, missionId: string) {
  return postJson<RewardResult>('/profile/claim', { playerId, missionId })
}

/** 보상형 광고를 끝까지 본 뒤: 그 판 보상 2배 또는 미션용 시청 */
export function adReward(playerId: string, request: AdRewardRequest) {
  return postJson<RewardResult>('/profile/ad-reward', { playerId, request })
}

/** 연구소 한 단계 올리기 */
export function buyLab(playerId: string, item: string) {
  return postJson<RewardResult>('/profile/lab', { playerId, item })
}

/** 한 판이 끝났다: 판 보상, 미션, 동네 랭킹 */
export function finishGame(playerId: string, req: FinishRequest) {
  return postJson<FinishResult>('/profile/finish', { playerId, ...req })
}

/** 동네 랭킹 보기 */
export function fetchRank(playerId: string, mode: 'wave' | 'infinity', lat: number, lng: number) {
  const q = new URLSearchParams({ playerId, mode, lat: String(lat), lng: String(lng) })
  return getJson<{ region: string | null; board: RankBoard | null }>(`/profile/rank?${q}`)
}
