import type { StoreKind } from '../types'

/**
 * 판 숫자 (기획서 '첫 밸런스 숫자'의 [제안] 값). 6단계 밸런스에서 시뮬레이터로 맞춘다.
 * 기획서에 없던 값(건물 체력, 캐릭터 체력 등)은 [제안]이라고 적었다.
 */
export const SIM = {
  /** 1초에 몇 번 계산하나. 판 계산은 늘 이 간격으로만 나아간다 */
  tickHz: 10,

  /** [제안] 첫 웨이브 전 준비 시간과 웨이브 사이 정비 시간 (기획서 90·30이 너무 길어 줄였다) */
  prepSeconds: 60,
  restSeconds: 10,
  startMoney: 80,
  /** 웨이브 모드는 여기까지 막으면 이긴다 */
  waveModeWaves: 20,

  player: {
    /** 기획서는 5 (몬스터 3보다 빠르게). 1km 맵에서 몬스터가 너무 느려 몬스터 8, 캐릭터 12로 올렸다 [제안] */
    speed: 12,
    /** [제안] 몬스터에게 맞는 체력 */
    hp: 100,
    captureSeconds: 3,
    /** [제안] 가게(가운데 점)에서 이 거리(m) 안이면 점령할 수 있다. 길과 떨어진 가게도 점령되게 */
    captureRange: 50,
    /** [제안] 가게 건물 벽에서 이 거리(m) 안이어도 점령할 수 있다 (큰 마트는 가운데 점이 멀어서) */
    captureWallRange: 15,
    /** [제안] 타워·병영은 캐릭터가 건물 벽에서 이 거리(m) 안에 있어야 지을 수 있다 */
    buildRange: 20,
    /** 캐릭터 몸 반지름 (m): 바리게이트에 이만큼 못 다가간다 */
    radius: 1,
  },

  stores: {
    /** [제안] 인컴은 기획서(3·6·12)의 2/3 (돈이 너무 많이 쌓여서) */
    small: { income: 2, captureCost: 80, hp: 1500 },
    mid: { income: 4, captureCost: 150, hp: 2500 },
    big: { income: 8, captureCost: 300, hp: 4000 },
  } satisfies Record<StoreKind, { income: number; captureCost: number; hp: number }>,
  /** [제안] 가게 체력은 기획서에 없다 (위 hp) */
  killReward: 1,

  barricade: {
    cost: 50,
    hp: 800,
    /** [제안] 아무 데나 원하는 방향으로 놓는 선. 길이 (m) */
    minLength: 4,
    maxLength: 30,
    /** [제안] 한 번에 세워 둘 수 있는 수. 판 안 연구로 하나씩 늘린다 */
    limit: 3,
    /** 초당 최대 체력의 1% */
    regenPerSecond: 0.01,
    /** [제안] 맞은 뒤 이 시간(초)이 지나야 회복한다 (몇 마리만 붙어도 결국 부서지게) */
    regenDelay: 5,
    refund: 0.75,
    /** 레벨업: 2~5레벨로 올리는 값 (기획서). 레벨마다 체력 1.6배 */
    levelCosts: [75, 110, 160, 240],
    levelHp: 1.6,
  },

  tower: { cost: 120, damage: 20, cooldown: 1, range: 35, hp: 600 },
  barracks: { cost: 100, hp: 600 },
  /** [제안] 사거리는 보스(30)보다 길게 35 (보스가 바깥에서 병력만 골라 쏘지 못하게) */
  troop: { cost: 30, hp: 60, damage: 10, cooldown: 1, range: 35, buildSeconds: 5, speed: 10 },
  /** 작업자: 본진에서 뽑는다. 다친 바리게이트·타워·병영·가게를 찾아가 고친다 (기획서 40원, 초당 20). 나머지는 [제안] */
  worker: { cost: 40, repairPerSecond: 20, hp: 40, speed: 10, reach: 4, limit: 4 },
  /** 본진을 고르면 무료로 받는 병력 */
  freeTroops: 1,

  /**
   * 판 안 연구 (본진에서). 할 때마다 비용이 growth배, 상한 없음.
   * 숫자 연구는 한 번에 효과 +5% (기획서: 첫 비용 50, 1.4배씩). 바리게이트 한도는 [제안]
   */
  research: {
    barricades: { cost: 100, growth: 1.5 },
    troopDamage: { cost: 50, growth: 1.4 },
    troopRate: { cost: 50, growth: 1.4 },
    towerDamage: { cost: 50, growth: 1.4 },
    towerRate: { cost: 50, growth: 1.4 },
    income: { cost: 50, growth: 1.4 },
    regen: { cost: 50, growth: 1.4 },
    barricadeHp: { cost: 50, growth: 1.4 },
  },
  /** 숫자 연구 한 단계 효과 */
  researchStep: 0.05,
  /** 티어 해금 연구: 2티어 300, 3티어 800. 티어가 오르면 병력·타워 공격력과 병력 체력 2배, 가격 2배 */
  tiers: { costs: [300, 800], power: 2, price: 2 },

  /**
   * 게임 밖 연구소 (5단계씩). 퍼센트 항목은 단계마다 3%, 시작 돈 +10, 무료 병력 +1 (기획서)
   */
  lab: {
    costs: [50, 100, 200, 400, 800],
    maxLevel: 5,
    percent: 0.03,
    startMoney: 10,
    freeTroops: 1,
  },

  /** 걸어 다니는 칸 지도 */
  nav: {
    /** 칸 한 변 (m) */
    cell: 2,
    /** [제안] 몬스터는 건물 벽에서 이만큼 떨어져야 지나간다 → 폭 약 5m보다 좁은 틈으로는 못 들어온다 */
    clearance: 2,
    /** 몬스터가 다 막혔을 때 바리게이트 칸을 지나는 값 (아주 비싸게: 돌아갈 길이 있으면 돌아간다) */
    barricadePenalty: 1_000_000,
  },

  monster: {
    hp: 20,
    damage: 3,
    cooldown: 1,
    /** 기획서는 3. [제안] 캐릭터(12)의 절반 */
    speed: 6,
    /** 근접 공격 거리 (m) */
    reach: 2,
    /** [제안] 몬스터끼리 이만큼 떨어져 선다 (겹치지 않게). 바리게이트·건물에는 맨 앞 몬스터만 닿는다 */
    spacing: 1.2,
    /** [제안] 캐릭터가 길로 이 거리(m) 안이면 쫓아온다 (멀면 건물·본진으로 간다) */
    aggro: 60,
    /** 건물·바리게이트를 때리는 거리 (몬스터는 벽에서 clearance만큼 떨어져 서니 그보다 길게) */
    hitRange: 3.5,
    /** 웨이브마다 체력 6%씩 */
    hpGrowth: 1.06,
  },
  wave: {
    firstCount: 20,
    /** 웨이브마다 17%씩 */
    countGrowth: 1.17,
    /** 한 웨이브 몬스터를 이 시간(초)에 걸쳐 내보낸다 */
    spawnSeconds: 20,
    /**
     * [제안] 웨이브가 시작되고 이 시간(초)이 지나면 남은 몬스터가 있어도 다음 웨이브가 온다 (보스가 살아 있으면 기다린다).
     * 몬스터가 맵 끝(500m)에서 걸어오는 데만 1분이 넘게 걸려, 다 잡을 때까지 기다리면 한 판이 40분을 넘는다
     */
    maxSeconds: 60,
    /** 동시에 살아 있는 몬스터 상한. 넘는 몫은 앞 무리가 줄면 나온다 */
    aliveCap: 500,
    /** [제안] 몬스터가 나오는 곳: 1웨이브에 zonesFirst곳, 웨이브마다 zonesPerWave곳씩 늘어난다 */
    zonesFirst: 2,
    zonesPerWave: 1,
  },
  bosses: {
    10: { hp: 3000, damage: 40, cooldown: 2, range: 30, speed: 5 },
    20: { hp: 12000, damage: 80, cooldown: 2, range: 40, speed: 5 },
  } as Record<number, { hp: number; damage: number; cooldown: number; range: number; speed: number }>,

} as const

export type SimConfig = typeof SIM
