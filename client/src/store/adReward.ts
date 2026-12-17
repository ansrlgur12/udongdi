import { create } from 'zustand'
import type { AdRewardRequest } from '@udongdi/shared/types'
import { adReward } from '../api/profile'
import { watchRewarded, type RewardedResult } from '../lib/ads'
import { useGame } from './game'
import { useProfile } from './profile'

/**
 * 보상형 광고를 보고 코인 받기: 판 보상 2배, 미션 "광고 1번 보기".
 * 광고를 끝까지 보면 서버에 알리고, 서버가 코인·미션을 계산해 돌려준 프로필로 바꾼다.
 */
interface AdRewardState {
  /** 광고를 보는 중이거나 서버에 알리는 중 */
  watching: boolean
  /** 2배로 받은 판 (rewardId → 더 받은 코인) */
  doubled: Record<string, number>
  error?: string
  /** 이 판 보상을 2배로. 받았으면 true */
  doubleClear: (rewardId: string) => Promise<boolean>
  /** 미션용으로 광고 한 번 보기 */
  watchForMission: () => Promise<boolean>
}

/** 보상형 광고가 실패한 까닭별 문구. 끝까지 안 본 것과 광고가 안 온 것을 나눠 보여 준다 */
function rewardedErrorText(result: Exclude<RewardedResult, { status: 'earned' }>): string {
  switch (result.status) {
    case 'closed':
      return '광고를 끝까지 봐야 코인을 받을 수 있어요'
    case 'not-ready':
      return '광고를 준비하지 못했어요. 잠시 뒤에 다시 해 주세요'
    case 'timeout':
      return '광고가 늦게 와요. 잠시 뒤에 다시 해 주세요'
    case 'load-failed':
      if (result.reason === 'no-fill' || result.reason === 'mediation-no-fill') return '지금 보여 줄 광고가 없어요. 잠시 뒤에 다시 해 주세요'
      if (result.reason === 'network-error') return '인터넷 연결을 확인하고 다시 해 주세요'
      return `광고를 불러오지 못했어요 (${result.reason})`
    case 'show-failed':
      return `광고를 띄우지 못했어요 (${result.reason})`
  }
}

export const useAdReward = create<AdRewardState>((set, get) => {
  const run = async (request: AdRewardRequest): Promise<number | null> => {
    const playerId = useGame.getState().playerId
    if (!playerId || get().watching) return null
    set({ watching: true, error: undefined })
    try {
      const result = await watchRewarded({ userId: playerId, customData: JSON.stringify(request) })
      if (result.status !== 'earned') {
        set({ error: rewardedErrorText(result) })
        return null
      }
      const res = await adReward(playerId, request)
      useProfile.setState({ profile: res.profile, gained: res.gained > 0 ? { amount: res.gained, at: Date.now() } : useProfile.getState().gained })
      return res.gained
    } catch (err) {
      set({ error: (err as Error).message })
      return null
    } finally {
      set({ watching: false })
    }
  }

  return {
    watching: false,
    doubled: {},
    async doubleClear(rewardId) {
      const gained = await run({ kind: 'double', rewardId })
      if (gained === null) return false
      set((s) => ({ doubled: { ...s.doubled, [rewardId]: gained } }))
      return true
    },
    async watchForMission() {
      return (await run({ kind: 'watch' })) !== null
    },
  }
})

// 새 판을 시작하거나 방을 나가면 지난 결과 화면의 메시지는 지운다
