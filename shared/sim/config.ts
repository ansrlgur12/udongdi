import type { StoreKind } from '../types'

/**
 * 판 숫자 (기획서 '첫 밸런스 숫자'의 [제안] 값). 6단계 밸런스에서 시뮬레이터로 맞춘다.
 * 기획서에 없던 값(건물 체력, 캐릭터 체력 등)은 [제안]이라고 적었다.
 */
export const SIM = {
  /** 1초에 몇 번 계산하나. 판 계산은 늘 이 간격으로만 나아간다 */
  tickHz: 10,

  prepSeconds: 90,
  restSeconds: 30,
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
    small: { income: 3, captureCost: 80, hp: 1500 },
    mid: { income: 6, captureCost: 150, hp: 2500 },
    big: { income: 12, captureCost: 300, hp: 4000 },
  } satisfies Record<StoreKind, { income: number; captureCost: number; hp: number }>,
  /** [제안] 가게 체력은 기획서에 없다 (위 hp) */
  killReward: 1,

  barricade: {
    cost: 50,
    hp: 800,
    /** 초당 최대 체력의 1% */
    regenPerSecond: 0.01,
    refund: 0.75,
  },

  tower: { cost: 120, damage: 20, cooldown: 1, range: 35, hp: 600 },
  barracks: { cost: 100, hp: 600 },
  /** [제안] 사거리는 보스(30)보다 길게 35 (보스가 바깥에서 병력만 골라 쏘지 못하게) */
  troop: { cost: 30, hp: 60, damage: 10, cooldown: 1, range: 35, buildSeconds: 5, speed: 10 },
  /** 본진을 고르면 무료로 받는 병력 */
  freeTroops: 1,

  monster: {
    hp: 20,
    damage: 3,
    cooldown: 1,
    /** 기획서는 3. 외곽(처음 1km, 지금 500m)에서 본진까지 1~2분이 되게 8 [제안] */
    speed: 8,
    /** 근접 공격 거리 (m) */
    reach: 2,
    /** [제안] 바리게이트·건물에 들러붙을 때 몬스터 사이 간격 (m). 길 폭에 한 줄로 이만큼씩 선다 */
    spacing: 1.6,
    /** [제안] 앞에서 이 줄 수까지만 때린다 (뒷줄은 기다린다) */
    attackRows: 2,
    /** 몬스터가 퍼져 서는 길 폭 (m) */
    roadWidth: { major: 16, minor: 8 },
    /** 웨이브마다 체력 6%씩 */
    hpGrowth: 1.06,
  },
  wave: {
    firstCount: 20,
    /** 웨이브마다 17%씩 */
    countGrowth: 1.17,
    /** 한 웨이브 몬스터를 이 시간(초)에 걸쳐 내보낸다 */
    spawnSeconds: 20,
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

  /** 몬스터 길 찾기: 바리게이트를 '지날 수는 있지만 아주 비싼 길'로 칠 때 더하는 거리 */
  barricadePenalty: 100_000,
} as const

export type SimConfig = typeof SIM
