import { describe, expect, it } from 'vitest'
import { AD_REWARD, ATTENDANCE_REWARDS } from '@udongdi/shared/config'
import { weekOf } from '../../common/kst'
import { ProfileStore } from './profile.store'

const ID = 'player-0001'
// 한국 시간 2026-11-12(목) 12시
const NOW = Date.UTC(2026, 10, 12, 3)
const DAY = 86_400_000

describe('ProfileStore', () => {
  it('처음에는 코인 0', () => {
    expect(new ProfileStore(':memory:').view(ID, NOW).coins).toBe(0)
  })

  it('한국 시간 월요일이 주의 시작', () => {
    expect(weekOf(NOW)).toBe('2026-11-09')
    // 일요일 23:59 (KST) 는 그 전 주
    expect(weekOf(Date.UTC(2026, 10, 15, 14, 59))).toBe('2026-11-09')
    expect(weekOf(Date.UTC(2026, 10, 15, 15, 0))).toBe('2026-11-16')
  })

  it('출석은 하루 한 번, 이어서 하면 보상이 늘고 하루 빠지면 처음부터', () => {
    const store = new ProfileStore(':memory:')
    expect(store.attend(ID, NOW).gained).toBe(ATTENDANCE_REWARDS[0])
    expect(() => store.attend(ID, NOW)).toThrow('이미 출석')
    expect(store.attend(ID, NOW + DAY).gained).toBe(ATTENDANCE_REWARDS[1])
    expect(store.view(ID, NOW + DAY).attendance.streak).toBe(2)
    // 하루 건너뜀
    expect(store.attend(ID, NOW + 3 * DAY).gained).toBe(ATTENDANCE_REWARDS[0])
  })

  it('미션은 다 해야 받고, 한 번만 받고, 다음 날 처음부터', () => {
    const store = new ProfileStore(':memory:')
    expect(() => store.claim(ID, 'd_games_1', NOW)).toThrow('아직')
    store.finishGame(ID, 0, NOW)
    const before = store.view(ID, NOW).coins
    expect(store.claim(ID, 'd_games_1', NOW).profile.coins).toBe(before + 15)
    expect(() => store.claim(ID, 'd_games_1', NOW)).toThrow('이미')
    expect(store.view(ID, NOW + DAY).missions.find((m) => m.id === 'd_games_1')).toEqual({ id: 'd_games_1', progress: 0, claimed: false })
    // 주간은 이어진다
    expect(store.view(ID, NOW + DAY).missions.find((m) => m.id === 'w_games_10')?.progress).toBe(1)
  })

  it('판 보상: 끝낸 판을 세고 준 만큼 코인이 는다. 0이면 2배 받을 id가 없다', () => {
    const store = new ProfileStore(':memory:')
    expect(store.finishGame(ID, 30, NOW).coins).toBe(30)
    expect(store.finishGame(ID, 0, NOW)).toEqual({ coins: 0, rewardId: null })
    expect(store.view(ID, NOW).coins).toBe(30)
    expect(store.view(ID, NOW).missions.find((m) => m.id === 'd_games_1')?.progress).toBe(1)
  })

  it('광고를 보면 그 판 보상을 한 번만 2배로, 내 보상만, 시간 안에만', () => {
    const store = new ProfileStore(':memory:')
    const { coins, rewardId } = store.finishGame(ID, 30, NOW)
    const before = store.view(ID, NOW).coins
    expect(() => store.adReward('player-9999', { kind: 'double', rewardId: rewardId! }, NOW)).toThrow('보상이 없어요')
    const res = store.adReward(ID, { kind: 'double', rewardId: rewardId! }, NOW + 1000)
    expect(res.gained).toBe(coins * (AD_REWARD.clearMultiplier - 1))
    expect(res.profile.coins).toBe(before + res.gained)
    expect(() => store.adReward(ID, { kind: 'double', rewardId: rewardId! }, NOW + 2000)).toThrow('이미')

    const late = store.finishGame(ID, 10, NOW)
    expect(() => store.adReward(ID, { kind: 'double', rewardId: late.rewardId! }, NOW + AD_REWARD.doubleWindowMs + 1)).toThrow('시간이 지났')
  })

  it('광고 보기 미션: 본 만큼 세고 다 보면 받는다', () => {
    const store = new ProfileStore(':memory:')
    expect(() => store.claim(ID, 'd_ads_1', NOW)).toThrow('아직')
    expect(store.adReward(ID, { kind: 'watch' }, NOW).gained).toBe(0)
    expect(store.view(ID, NOW).missions.find((m) => m.id === 'd_ads_1')?.progress).toBe(1)
    expect(store.claim(ID, 'd_ads_1', NOW).gained).toBe(20)
    // 하루 상한까지만 센다
    for (let i = 0; i < AD_REWARD.watchDailyCap + 5; i++) store.adReward(ID, { kind: 'watch' }, NOW)
    expect((store as unknown as { stat: (id: string, p: string, s: string) => number }).stat(ID, 'd:2026-11-12', 'ads')).toBe(AD_REWARD.watchDailyCap)
  })

})
