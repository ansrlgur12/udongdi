/** 미션이 세는 것: 게임한 시간(분), 끝낸 판, 출석, 끝까지 본 보상형 광고 */
export type MissionStat = 'minutes' | 'games' | 'attend' | 'ads'

export interface MissionDef {
  id: string
  period: 'daily' | 'weekly'
  stat: MissionStat
  goal: number
  reward: number
  title: string
}

export interface MissionProgress {
  id: string
  progress: number
  claimed: boolean
}

export interface ProfileView {
  /** 연구소 돈 (판 밖에서 쓰는 돈. 판 안 돈과 다르다) */
  coins: number
  attendance: {
    /** 연속 출석 일수 (오늘 받았으면 오늘 포함) */
    streak: number
    claimedToday: boolean
    /** 오늘 받으면(받았으면) 받는 코인 */
    todayReward: number
  }
  missions: MissionProgress[]
  /** 한국 시간 오늘, 이번 주 월요일 (YYYY-MM-DD) */
  day: string
  week: string
}

/** 보상을 받은 결과: 늘어난 코인과 바뀐 프로필 */
export interface RewardResult {
  gained: number
  profile: ProfileView
}

/** 한 판을 끝내고 받은 코인. rewardId로 광고를 보고 2배를 받는다 (0코인이면 null) */
export interface ClearReward {
  coins: number
  rewardId: string | null
}

/** 보상형 광고를 끝까지 본 뒤 받는 것: 그 판 보상 2배, 또는 미션용 시청 횟수 */
export type AdRewardRequest = { kind: 'double'; rewardId: string } | { kind: 'watch' }
