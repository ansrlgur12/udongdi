import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AdRewardRequest, ClearReward, MissionStat, ProfileView, RewardResult } from '@udongdi/shared/types'
import { AD_REWARD, ATTENDANCE_REWARDS, MISSIONS } from '@udongdi/shared/config'
import { LAB_ITEMS, labCost, SIM, type LabItem } from '@udongdi/shared/sim'
import { HttpError } from '../../common/http-error'
import { dayBefore, dayOf, weekOf } from '../../common/kst'
import { adWatchVerified } from './ad-verify'
import { DATA_DIR } from '../../common/paths'

/** 미션 말고 안에서만 세는 것: 오늘 광고로 2배 받은 판 수 */
type Stat = MissionStat | 'adDoubles'

interface GameRewardRow {
  player_id: string
  coins: number
  doubled: number
  created_at: number
}

interface ProfileRow {
  coins: number
  last_attend: string | null
  streak: number
}

/**
 * 게스트 한 명의 지갑(연구소 돈), 출석, 미션 진행.
 * 진행은 기간(d:날짜, w:월요일)마다 따로 세서, 날짜가 바뀌면 저절로 처음부터 시작한다.
 */
export class ProfileStore {
  private readonly db: DatabaseSync

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        player_id TEXT PRIMARY KEY,
        coins INTEGER NOT NULL,
        last_attend TEXT,
        streak INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profile_stats (
        player_id TEXT NOT NULL,
        period TEXT NOT NULL,
        stat TEXT NOT NULL,
        value INTEGER NOT NULL,
        PRIMARY KEY (player_id, period, stat)
      );
      CREATE TABLE IF NOT EXISTS profile_claims (
        player_id TEXT NOT NULL,
        period TEXT NOT NULL,
        mission_id TEXT NOT NULL,
        PRIMARY KEY (player_id, period, mission_id)
      );
      CREATE TABLE IF NOT EXISTS profile_lab (
        player_id TEXT NOT NULL,
        item TEXT NOT NULL,
        level INTEGER NOT NULL,
        PRIMARY KEY (player_id, item)
      );
      CREATE TABLE IF NOT EXISTS profile_game_rewards (
        reward_id TEXT PRIMARY KEY,
        player_id TEXT NOT NULL,
        coins INTEGER NOT NULL,
        doubled INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)
  }

  private row(playerId: string): ProfileRow {
    const found = this.db.prepare('SELECT coins, last_attend, streak FROM profiles WHERE player_id = ?').get(playerId) as ProfileRow | undefined
    if (found) return found
    const fresh: ProfileRow = { coins: 0, last_attend: null, streak: 0 }
    this.db.prepare('INSERT INTO profiles (player_id, coins, last_attend, streak) VALUES (?, ?, ?, ?)').run(playerId, fresh.coins, fresh.last_attend, fresh.streak)
    return fresh
  }

  private addCoins(playerId: string, n: number) {
    this.db.prepare('UPDATE profiles SET coins = coins + ? WHERE player_id = ?').run(n, playerId)
  }

  private stat(playerId: string, period: string, stat: Stat): number {
    const r = this.db.prepare('SELECT value FROM profile_stats WHERE player_id = ? AND period = ? AND stat = ?').get(playerId, period, stat) as
      | { value: number }
      | undefined
    return r?.value ?? 0
  }

  private bump(playerId: string, period: string, stat: Stat, n: number) {
    this.db
      .prepare(
        `INSERT INTO profile_stats (player_id, period, stat, value) VALUES (?, ?, ?, ?)
         ON CONFLICT (player_id, period, stat) DO UPDATE SET value = value + excluded.value`,
      )
      .run(playerId, period, stat, n)
  }

  /** 오늘·이번 주 기록에 함께 더한다 */
  addStat(playerId: string, stat: MissionStat, n = 1, now = Date.now()) {
    this.row(playerId)
    this.bump(playerId, `d:${dayOf(now)}`, stat, n)
    this.bump(playerId, `w:${weekOf(now)}`, stat, n)
  }

  /** 게임 밖 연구소 단계 */
  lab(playerId: string): Record<LabItem, number> {
    const rows = this.db.prepare('SELECT item, level FROM profile_lab WHERE player_id = ?').all(playerId) as Array<{ item: string; level: number }>
    const out = {} as Record<LabItem, number>
    for (const k of LAB_ITEMS) out[k] = 0
    for (const r of rows) if ((LAB_ITEMS as string[]).includes(r.item)) out[r.item as LabItem] = r.level
    return out
  }

  /** 연구소 한 단계 올리기 (연구소 돈으로) */
  buyLab(playerId: string, item: string, now = Date.now()): RewardResult {
    if (!(LAB_ITEMS as string[]).includes(item)) throw new HttpError(404, '없는 연구예요')
    const row = this.row(playerId)
    const level = this.lab(playerId)[item as LabItem]
    if (level >= SIM.lab.maxLevel) throw new HttpError(409, '이미 다 올렸어요')
    const cost = labCost(level)
    if (row.coins < cost) throw new HttpError(409, '연구소 돈이 모자라요')
    this.addCoins(playerId, -cost)
    this.db
      .prepare('INSERT INTO profile_lab (player_id, item, level) VALUES (?, ?, 1) ON CONFLICT (player_id, item) DO UPDATE SET level = level + 1')
      .run(playerId, item)
    return { gained: 0, profile: this.view(playerId, now) }
  }

  view(playerId: string, now = Date.now()): ProfileView {
    const row = this.row(playerId)
    const day = dayOf(now)
    const week = weekOf(now)
    const claimed = new Set(
      (
        this.db.prepare('SELECT period, mission_id FROM profile_claims WHERE player_id = ? AND period IN (?, ?)').all(playerId, `d:${day}`, `w:${week}`) as Array<{
          period: string
          mission_id: string
        }>
      ).map((r) => `${r.period}|${r.mission_id}`),
    )
    const claimedToday = row.last_attend === day
    // 어제 받았으면 이어지고, 아니면 오늘 받을 때 1일째부터
    const streak = claimedToday ? row.streak : row.last_attend === dayBefore(day) ? row.streak : 0
    const todayStreak = claimedToday ? streak : streak + 1
    return {
      coins: row.coins,
      attendance: { streak, claimedToday, todayReward: ATTENDANCE_REWARDS[(todayStreak - 1) % ATTENDANCE_REWARDS.length] },
      missions: MISSIONS.map((m) => {
        const period = m.period === 'daily' ? `d:${day}` : `w:${week}`
        return { id: m.id, progress: Math.min(m.goal, this.stat(playerId, period, m.stat)), claimed: claimed.has(`${period}|${m.id}`) }
      }),
      lab: this.lab(playerId),
      day,
      week,
    }
  }

  attend(playerId: string, now = Date.now()): RewardResult {
    const before = this.view(playerId, now)
    if (before.attendance.claimedToday) throw new HttpError(409, '오늘은 이미 출석했어요')
    const gained = before.attendance.todayReward
    this.db.prepare('UPDATE profiles SET last_attend = ?, streak = ? WHERE player_id = ?').run(before.day, before.attendance.streak + 1, playerId)
    this.addCoins(playerId, gained)
    this.addStat(playerId, 'attend', 1, now)
    return { gained, profile: this.view(playerId, now) }
  }

  claim(playerId: string, missionId: string, now = Date.now()): RewardResult {
    const mission = MISSIONS.find((m) => m.id === missionId)
    if (!mission) throw new HttpError(404, '없는 미션이에요')
    const state = this.view(playerId, now).missions.find((m) => m.id === missionId)!
    if (state.claimed) throw new HttpError(409, '이미 받은 보상이에요')
    if (state.progress < mission.goal) throw new HttpError(409, '아직 미션을 다 하지 않았어요')
    const period = mission.period === 'daily' ? `d:${dayOf(now)}` : `w:${weekOf(now)}`
    this.db.prepare('INSERT INTO profile_claims (player_id, period, mission_id) VALUES (?, ?, ?)').run(playerId, period, missionId)
    this.addCoins(playerId, mission.reward)
    return { gained: mission.reward, profile: this.view(playerId, now) }
  }

  /**
   * 한 판을 끝냈다: 미션(끝낸 판)을 세고 판 보상 coins를 준다. 광고로 2배를 받을 때 쓰는 id를 돌려준다.
   * 얼마를 줄지(버틴 웨이브에 따라)는 7단계에서 정한다
   */
  finishGame(playerId: string, coins: number, now = Date.now(), minutes = 0): ClearReward {
    this.addStat(playerId, 'games', 1, now)
    if (minutes > 0) this.addStat(playerId, 'minutes', minutes, now)
    if (coins <= 0) return { coins: 0, rewardId: null }
    this.addCoins(playerId, coins)
    const rewardId = randomUUID()
    this.db
      .prepare('INSERT INTO profile_game_rewards (reward_id, player_id, coins, doubled, created_at) VALUES (?, ?, ?, 0, ?)')
      .run(rewardId, playerId, coins, now)
    return { coins, rewardId }
  }

  /**
   * 보상형 광고를 끝까지 봤다: 그 판 보상을 2배로 하거나(double), 미션용 시청 횟수만 센다(watch).
   * 지금은 앱의 말을 믿는다. AdMob 승인 뒤 서버 측 확인(SSV)을 붙일 자리는 ad-verify.ts
   */
  adReward(playerId: string, req: AdRewardRequest, now = Date.now()): RewardResult {
    if (!adWatchVerified(playerId, req)) throw new HttpError(403, '광고 시청을 확인하지 못했어요')
    this.row(playerId)
    const today = `d:${dayOf(now)}`
    let gained = 0
    if (req.kind === 'double') {
      const reward = this.db.prepare('SELECT player_id, coins, doubled, created_at FROM profile_game_rewards WHERE reward_id = ?').get(req.rewardId) as
        | GameRewardRow
        | undefined
      if (!reward || reward.player_id !== playerId) throw new HttpError(404, '받을 수 있는 보상이 없어요')
      if (reward.doubled) throw new HttpError(409, '이미 2배로 받았어요')
      if (now - reward.created_at > AD_REWARD.doubleWindowMs) throw new HttpError(409, '2배로 받을 수 있는 시간이 지났어요')
      if (this.stat(playerId, today, 'adDoubles') >= AD_REWARD.doubleDailyCap) throw new HttpError(409, '오늘은 광고 2배를 다 받았어요')
      gained = reward.coins * (AD_REWARD.clearMultiplier - 1)
      this.db.prepare('UPDATE profile_game_rewards SET doubled = 1 WHERE reward_id = ?').run(req.rewardId)
      this.bump(playerId, today, 'adDoubles', 1)
      this.addCoins(playerId, gained)
    }
    // 미션(광고 보기)은 하루 상한까지만 센다
    if (this.stat(playerId, today, 'ads') < AD_REWARD.watchDailyCap) this.addStat(playerId, 'ads', 1, now)
    return { gained, profile: this.view(playerId, now) }
  }
}

let store: ProfileStore | null = null

/** 서버 전체가 쓰는 프로필 저장소 (기록과 같은 파일) */
export function profiles() {
  store ??= new ProfileStore(process.env.RECORDS_DB ?? resolve(DATA_DIR, 'records.db'))
  return store
}
