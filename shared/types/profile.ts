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
  /** 게임 밖 연구소 단계 (항목 → 0~5). 항목 이름은 shared/sim의 LabItem */
  lab: Record<string, number>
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

/** 동네 랭킹 판 (동네·모드 하나) */
export interface RankBoard {
  region: string
  mode: 'wave' | 'infinity'
  /** 이 동네에 기록이 있는 플레이어 수 */
  players: number
  top: Array<{ rank: number; name: string; waves: number; me: boolean }>
  /** 내 순위 (기록이 없으면 null) */
  me: { rank: number; waves: number } | null
}

/** 한 판이 끝나서 서버에 알리는 것 */
export interface FinishRequest {
  mode: 'wave' | 'infinity'
  /** 다 막은 웨이브 수 */
  waves: number
  won: boolean
  /** 판을 한 시간 (초, 미션에 센다) */
  seconds: number
  /** 맵 중심 (동네 랭킹) */
  lat: number
  lng: number
}

export interface FinishResult {
  reward: ClearReward
  profile: ProfileView
  /** 랭킹 동네 이름 (못 찾으면 null) */
  region: string | null
  /** 이 동네 새 최고 기록인가 */
  newBest: boolean
  board: RankBoard | null
}
