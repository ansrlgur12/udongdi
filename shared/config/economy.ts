import type { MissionDef } from '../types'

/** 출석: 연속 출석 일수에 따라 (7일마다 처음부터) */
export const ATTENDANCE_REWARDS = [10, 10, 15, 15, 20, 20, 50]

/** 일일(한국 시간 0시) · 주간(월요일 0시) 미션. 우동디 미션은 7단계에서 다시 정한다 */
export const MISSIONS: MissionDef[] = [
  { id: 'd_minutes_10', period: 'daily', stat: 'minutes', goal: 10, reward: 10, title: '10분 동안 게임하기' },
  { id: 'd_games_1', period: 'daily', stat: 'games', goal: 1, reward: 15, title: '한 판 끝내기' },
  { id: 'd_minutes_30', period: 'daily', stat: 'minutes', goal: 30, reward: 20, title: '30분 동안 게임하기' },
  { id: 'd_games_3', period: 'daily', stat: 'games', goal: 3, reward: 25, title: '세 판 끝내기' },
  { id: 'd_ads_1', period: 'daily', stat: 'ads', goal: 1, reward: 20, title: '광고 1번 보기' },

  { id: 'w_attend_5', period: 'weekly', stat: 'attend', goal: 5, reward: 50, title: '5일 출석하기' },
  { id: 'w_games_10', period: 'weekly', stat: 'games', goal: 10, reward: 60, title: '열 판 끝내기' },
]

/**
 * 광고 보상. 광고 단위 ID(테스트/실제)는 앱의 client/src/lib/ads/units.ts 한곳에 있다.
 * - 결과 화면에서 보상형 광고를 끝까지 보면 그 판 코인을 clearMultiplier배로 (판마다 한 번, 끝나고 doubleWindowMs 안에)
 * - 하루에 2배를 받을 수 있는 판은 doubleDailyCap판까지
 * - 미션용 광고 시청은 하루 watchDailyCap번까지만 센다 (2배 광고도 함께 센다)
 */
export const AD_REWARD = {
  clearMultiplier: 2,
  doubleWindowMs: 30 * 60_000,
  doubleDailyCap: 10,
  watchDailyCap: 20,
}

/**
 * 한 판이 끝나고 결과 화면을 떠날 때 전면 광고.
 * everyGames판마다 한 번, 앞 광고와 minIntervalMs 넘게 떨어져 있을 때만. 그 판에 보상형 광고를 봤으면 건너뛴다
 */
export const GAME_END_INTERSTITIAL = { everyGames: 1, minIntervalMs: 60_000 }

/** 판 보상 (연구소 돈): 막은 웨이브당 perWave, 웨이브 모드 20웨이브를 다 막으면 clearBonus 더 (기획서) */
export const GAME_REWARD = { perWave: 10, clearBonus: 100 }
