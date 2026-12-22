import { create } from 'zustand'
import type { FinishResult, LatLng } from '@udongdi/shared/types'
import { finishGame } from '../api/profile'
import { useGame } from './game'
import { useProfile } from './profile'
import type { PlayResult } from './play'

/**
 * 한 판이 끝나면 서버에 알려 판 보상(연구소 돈)·미션·동네 랭킹을 받는다. 판마다 한 번
 */
interface ResultState {
  /** 보낸 판 (PlayResult.at) */
  sentFor: number | null
  sending: boolean
  data: FinishResult | null
  error?: string
  send: (result: PlayResult, center: LatLng, seconds: number) => Promise<void>
}

export const useResult = create<ResultState>((set, get) => ({
  sentFor: null,
  sending: false,
  data: null,

  async send(result, center, seconds) {
    if (get().sentFor === result.at) return
    const playerId = useGame.getState().playerId
    set({ sentFor: result.at, sending: true, data: null, error: undefined })
    if (!playerId) return set({ sending: false, error: '게스트 정보를 읽지 못했어요' })
    try {
      const data = await finishGame(playerId, { mode: result.mode, waves: result.waves, won: result.won, seconds, lat: center.lat, lng: center.lng })
      useProfile.setState({ profile: data.profile, gained: data.reward.coins > 0 ? { amount: data.reward.coins, at: Date.now() } : useProfile.getState().gained })
      set({ data })
    } catch (err) {
      set({ error: (err as Error).message })
    } finally {
      set({ sending: false })
    }
  },
}))
