import { describe, expect, it } from 'vitest'
import { ProfileStore } from '../profile/profile.store'
import { RankStore, guestName } from './rank.store'
import { regionName } from './region'

describe('연구소와 동네 랭킹', () => {
  it('연구소: 판 보상으로 받은 돈으로 단계를 올리고, 5단계가 끝', () => {
    const store = new ProfileStore(':memory:')
    expect(() => store.buyLab('p-00000001', 'income')).toThrow('모자라')
    store.finishGame('p-00000001', 2000)
    for (let i = 0; i < 5; i++) store.buyLab('p-00000001', 'income')
    expect(() => store.buyLab('p-00000001', 'income')).toThrow('다 올렸')
    const v = store.view('p-00000001')
    expect(v.lab.income).toBe(5)
    expect(v.coins).toBe(2000 - 1550)
    expect(() => store.buyLab('p-00000001', 'nope')).toThrow('없는')
  })

  it('랭킹: 동네·모드마다 최고 기록 하나, 웨이브가 같으면 먼저 한 사람이 위', () => {
    const r = new RankStore(':memory:')
    expect(r.record('마포구 상암동', 'wave', 'a', 5, 1)).toBe(true)
    expect(r.record('마포구 상암동', 'wave', 'a', 3, 2)).toBe(false)
    r.record('마포구 상암동', 'wave', 'b', 7, 3)
    r.record('마포구 상암동', 'wave', 'c', 5, 0)
    r.record('마포구 상암동', 'infinity', 'a', 30, 4)
    const b = r.board('마포구 상암동', 'wave', 'a')
    expect(b.players).toBe(3)
    expect(b.top.map((t) => t.waves)).toEqual([7, 5, 5])
    expect(b.me).toEqual({ rank: 3, waves: 5 })
    expect(b.top[2].me).toBe(true)
    expect(b.top[0].name).toBe(guestName('b'))
  })

  it('동네 이름: 구와 동', () => {
    expect(regionName({ quarter: '상암동', borough: '마포구', city: '서울특별시' })).toBe('마포구 상암동')
    expect(regionName({ city: '서울특별시' })).toBeNull()
  })
})
