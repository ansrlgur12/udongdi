import type { AdRewardRequest, ProfileView, RewardResult } from '@udongdi/shared/types'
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
