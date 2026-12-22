import { create } from 'zustand'
import type { ProfileView } from '@udongdi/shared/types'
import { attend, buyLab, claimMission, fetchProfile } from '../api/profile'
import { useGame } from './game'

/** 연구소 돈(coins)·출석·미션. 서버가 계산하고 앱은 받은 그대로 보여 준다 */
interface ProfileState {
  profile: ProfileView | null
  busy: boolean
  error?: string
  /** 방금 받은 코인 (잠깐 띄워 준다) */
  gained: { amount: number; at: number } | null
  refresh: () => Promise<void>
  attend: () => Promise<void>
  claim: (missionId: string) => Promise<void>
  /** 연구소 한 단계 올리기 */
  buyLab: (item: string) => Promise<void>
}

export const useProfile = create<ProfileState>((set, get) => {
  const playerId = () => useGame.getState().playerId

  /** 요청 하나를 보내고 결과 프로필로 바꾼다. 실패하면 error */
  const run = async (fn: (id: string) => Promise<ProfileView | { gained: number; profile: ProfileView }>) => {
    const id = playerId()
    if (!id || get().busy) return false
    set({ busy: true, error: undefined })
    try {
      const res = await fn(id)
      if ('gained' in res) set({ profile: res.profile, gained: { amount: res.gained, at: Date.now() } })
      else set({ profile: res })
      return true
    } catch (err) {
      set({ error: (err as Error).message })
      return false
    } finally {
      set({ busy: false })
    }
  }

  return {
    profile: null,
    busy: false,
    gained: null,

    async refresh() {
      const id = playerId()
      if (!id) return
      try {
        set({ profile: await fetchProfile(id), error: undefined })
      } catch (err) {
        set({ error: (err as Error).message })
      }
    },
    attend: () => run(attend).then(() => undefined),
    claim: (missionId) => run((id) => claimMission(id, missionId)).then(() => undefined),
    buyLab: (item) => run((id) => buyLab(id, item)).then(() => undefined),
  }
})

