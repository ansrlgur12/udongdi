import type { StoreKind } from '../types'
import { SIM } from './config'
import { cellCenter, cellOf, costAt, downhill, INF, navField, nearestOpen, stampSegment, type NavField } from './nav'
import { randomInt } from './rng'
import { distToRing, distToSeg, inWall, posXY, type World } from './world'

/**
 * 우동디 판 계산 (화면 없이 돈다). 폰·Node 시뮬레이터·서버 기록 확인이 같은 코드를 쓴다.
 *
 * 지키는 것 (같은 입력이면 어느 기기에서든 같은 결과):
 *  - 고정 틱 (SIM.tickHz). step 한 번 = 한 틱
 *  - 난수는 state.rng 하나 (rng.ts). Math.random 금지
 *  - 사칙연산과 Math.sqrt만. Math.hypot·sin·cos·atan2·pow 금지 (기기마다 끝자리가 다를 수 있다)
 *  - 플레이어가 하는 일은 모두 Command로만 들어온다. 화면은 state를 직접 바꾸지 않는다
 *  - 배열은 늘 같은 순서로 돈다 (Set·Map 순회로 판을 바꾸지 않는다)
 *
 * 이동: 몬스터·병력·캐릭터 모두 길에 묶이지 않고 칸 지도(nav.ts)로 걷는다.
 * 건물은 아무도 못 지나가고, 몬스터는 폭 약 5m보다 좁은 틈도 못 지나간다. 바리게이트는 아무 데나 놓는 선이다.
 */

export type Mode = 'wave' | 'infinity'
export type Phase = 'prep' | 'wave' | 'rest' | 'won' | 'lost'

export interface Point {
  x: number
  y: number
}

export interface PlayerState {
  /** 캐릭터가 서 있는 곳 */
  x: number
  y: number
  hp: number
  money: number
  alive: boolean
  /** 본진 가게 번호 (아직 없으면 -1) */
  base: number
  /** 걸어가는 곳 (없으면 null) */
  goal: Point | null
  /** 조이스틱 방향 (-100~100 정수, 놓으면 null). 있으면 goal보다 먼저 */
  steer: { x: number; y: number } | null
  /** 점령하는 가게 (없으면 -1)와 가게 가까이 머문 시간 */
  capturing: number
  captureTime: number
  /** 판 안 숫자 연구 단계 */
  research: Record<StatResearch, number>
  /** 병력·타워 티어 (1~3) */
  tier: number
  /** 게임 밖 연구소 단계 (판을 시작할 때 정해져 판 안에서는 바뀌지 않는다) */
  lab: Record<LabItem, number>
  /** 본진 무료 병력이 모이는 곳 (없으면 본진 앞). 예전 저장에는 없다 */
  baseRally?: Point | null
}

/** 판 안 숫자 연구 (바리게이트 한도와 +5% 항목들) */
export type StatResearch = 'barricades' | 'troopDamage' | 'troopRate' | 'towerDamage' | 'towerRate' | 'income' | 'regen' | 'barricadeHp'
export const STAT_RESEARCH: StatResearch[] = ['barricades', 'troopDamage', 'troopRate', 'towerDamage', 'towerRate', 'income', 'regen', 'barricadeHp']
/** 게임 밖 연구소 항목 */
export type LabItem = 'income' | 'barricadeHp' | 'startMoney' | 'freeTroops' | 'speed' | 'capture' | 'repair'
export const LAB_ITEMS: LabItem[] = ['income', 'barricadeHp', 'startMoney', 'freeTroops', 'speed', 'capture', 'repair']

export interface StoreState {
  /** 주인 (없으면 -1) */
  owner: number
  hp: number
  /** 무너져 회색이 된 가게의 옛 주인 (없으면 -1). 옛 주인은 공짜로 되찾는다 */
  lost: number
}

/** 일반 건물: 0 그대로, 1 타워, 2 병영, 3 무너짐 (다시 못 짓는다) */
export interface BuildingState {
  kind: 0 | 1 | 2 | 3
  owner: number
  hp: number
  cooldown: number
  /** 병영: 뽑을 병력 수와 지금 뽑는 데 남은 시간 */
  queue: number
  produce: number
  /** 병영: 병력이 모이는 곳 */
  rally: Point | null
}

export interface BarricadeState {
  owner: number
  alive: boolean
  /** 선의 양 끝 */
  x1: number
  y1: number
  x2: number
  y2: number
  hp: number
  maxHp: number
  /** 마지막으로 맞은 뒤 지난 시간 (초). 맞고 있으면 회복하지 않는다 */
  calm: number
  /** 레벨 (1~5) */
  level: number
  /** 짓고 올리는 데 든 돈 (철거하면 75% 돌려받는다) */
  spent: number
}

export interface MonsterState {
  x: number
  y: number
  hp: number
  cooldown: number
  /** 0 보통, 아니면 보스 웨이브 번호 (10, 20) */
  boss: number
}

export interface TroopState {
  owner: number
  x: number
  y: number
  hp: number
  cooldown: number
  /** 모이는 곳: 병영 번호, 본진 무료 병력은 -1 - 가게 번호 */
  home: number
  /** 뽑을 때의 티어 */
  tier: number
}

/** 작업자가 고칠 것: 바리게이트 번호, 가게는 STORE_JOB + 번호, 일반 건물(타워·병영)은 BUILDING_JOB + 번호 */
export const STORE_JOB = 1_000_000
export const BUILDING_JOB = 2_000_000

export interface WorkerState {
  owner: number
  x: number
  y: number
  hp: number
  /** 지금 고치러 가는 것 (없으면 -1) */
  job: number
  /** 플레이어가 '여기 수리'로 보낸 곳 (다 고치면 -1로 돌아가 다시 알아서 찾는다) */
  order: number
}

export interface GameState {
  tick: number
  rng: number
  mode: Mode
  phase: Phase
  /** 지금 웨이브 (준비 시간에는 0) */
  wave: number
  /** 이번 단계에 남은 시간 (초). 준비·정비는 다음 웨이브까지, 웨이브 중에는 남은 몬스터가 있어도 다음 웨이브가 오기까지 */
  timer: number
  /** 이번 웨이브에서 아직 안 나온 몬스터 */
  toSpawn: number
  spawnAcc: number
  /** 몬스터가 나오는 외곽 노드 (웨이브가 지날수록 늘어난다) */
  zones: number[]
  zoneTurn: number
  /** 보스가 아직 안 나왔으면 그 웨이브 번호 */
  bossPending: number
  players: PlayerState[]
  stores: StoreState[]
  buildings: BuildingState[]
  barricades: BarricadeState[]
  monsters: MonsterState[]
  troops: TroopState[]
  workers: WorkerState[]
  /** 잡은 몬스터 (기록용) */
  kills: number
  /** 웨이브 물량 배수 (혼자 1, 둘이면 2) */
  crowd: number
  /** 웨이브 모드에서 이 웨이브까지 막으면 승리 */
  lastWave: number
  /** 보스를 내보내나 */
  bosses: boolean
}

export type ResearchItem = StatResearch | 'tier'

export type Command =
  | { tick: number; player: number; kind: 'move'; x: number; y: number }
  | { tick: number; player: number; kind: 'steer'; x: number; y: number }
  | { tick: number; player: number; kind: 'capture'; store: number }
  | { tick: number; player: number; kind: 'barricade'; x1: number; y1: number; x2: number; y2: number }
  | { tick: number; player: number; kind: 'demolish'; barricade: number }
  | { tick: number; player: number; kind: 'upgrade'; barricade: number }
  | { tick: number; player: number; kind: 'tower'; building: number }
  | { tick: number; player: number; kind: 'barracks'; building: number }
  | { tick: number; player: number; kind: 'troop'; building: number }
  /** 병력이 모이는 곳: building은 병영 번호, -1이면 본진 무료 병력 */
  | { tick: number; player: number; kind: 'rally'; building: number; x: number; y: number }
  /** 모이는 곳을 지운다 (병영 앞·본진 앞으로 돌아간다) */
  | { tick: number; player: number; kind: 'rallyHome'; building: number }
  | { tick: number; player: number; kind: 'research'; item: ResearchItem }
  | { tick: number; player: number; kind: 'worker' }
  | { tick: number; player: number; kind: 'repair'; target: number }

export const DT = 1 / SIM.tickHz

/** 판 하나: 상태 + 다시 만들 수 있는 계산 거리(길 지도). 길 지도는 상태에서 언제든 다시 만들 수 있어 저장하지 않는다 */
export interface Game {
  world: World
  state: GameState
  cache: Cache
  /**
   * 화면 연출용 공격 기록 (앱이 [] 를 넣어 두면 틱마다 쌓고, 앱이 읽고 비운다).
   * 판 상태(state)가 아니라 해시·저장에 들어가지 않고, 판 계산에도 쓰지 않는다. 시뮬레이터는 넣지 않는다
   */
  fx?: FxEvent[]
}

/** 공격 연출 하나: 누가(who) (ax, ay)에서 (bx, by)를 쳤다 */
export interface FxEvent {
  kind: 'melee' | 'boss' | 'troop' | 'tower' | 'repair'
  who: object | null
  ax: number
  ay: number
  bx: number
  by: number
}

function fx(game: Game, kind: FxEvent['kind'], who: object | null, ax: number, ay: number, bx: number, by: number) {
  game.fx?.push({ kind, who, ax, ay, bx, by })
}

/** 구조물 번호(가게, 100000+건물)의 자리 */
function structureXY(game: Game, id: number): Point {
  const w = id >= 100000 ? game.world.buildings[id - 100000] : game.world.stores[id]
  return { x: w.x, y: w.y }
}

/** 선분에서 (x, y)에 가장 가까운 점 */
function closestOnSeg(x: number, y: number, x1: number, y1: number, x2: number, y2: number): Point {
  const dx = x2 - x1
  const dy = y2 - y1
  const l2 = dx * dx + dy * dy
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0
  return { x: x1 + dx * t, y: y1 + dy * t }
}

interface Cache {
  /** 칸 → 그 칸을 막은 바리게이트 번호 (없으면 -1) */
  bar: Int32Array
  /** 몬스터 길 지도: 1 노출된 캐릭터, 2 노출된 건물, 3 본진 (바리게이트를 아주 비싼 길로) */
  players: NavField | null
  structures: NavField | null
  base: NavField | null
  /** 캐릭터·병력이 걸어가는 곳(칸)별 지도 (바리게이트에 막힌다) */
  walk: Map<number, NavField>
  /** 1번 지도를 만든 캐릭터 칸 (멀리 움직이면 다시) */
  playerCells: number[]
  dirty: boolean
}

export interface GameOptions {
  seed: number
  mode?: Mode
  players?: number
  lastWave?: number
  bosses?: boolean
  /** 게임 밖 연구소 단계 (모든 플레이어 같게) */
  lab?: Partial<Record<LabItem, number>>
}

export function createGame(world: World, opts: GameOptions): Game {
  const n = opts.players ?? 1
  const start = startPoint(world)
  const lab = {} as Record<LabItem, number>
  for (const k of LAB_ITEMS) {
    const v = opts.lab?.[k] ?? 0
    lab[k] = Number.isInteger(v) ? Math.max(0, Math.min(SIM.lab.maxLevel, v)) : 0
  }
  const research = {} as Record<StatResearch, number>
  for (const k of STAT_RESEARCH) research[k] = 0
  const state: GameState = {
    tick: 0,
    rng: opts.seed | 0,
    mode: opts.mode ?? 'wave',
    phase: 'prep',
    wave: 0,
    timer: SIM.prepSeconds,
    toSpawn: 0,
    spawnAcc: 0,
    zones: [],
    zoneTurn: 0,
    bossPending: 0,
    players: Array.from({ length: n }, () => ({
      x: start.x,
      y: start.y,
      hp: SIM.player.hp,
      money: SIM.startMoney + lab.startMoney * SIM.lab.startMoney,
      alive: true,
      base: -1,
      goal: null,
      steer: null,
      capturing: -1,
      captureTime: 0,
      research: { ...research },
      tier: 1,
      lab: { ...lab },
    })),
    stores: world.stores.map(() => ({ owner: -1, hp: 0, lost: -1 })),
    buildings: world.buildings.map(() => ({ kind: 0, owner: -1, hp: 0, cooldown: 0, queue: 0, produce: 0, rally: null })),
    barricades: [],
    monsters: [],
    troops: [],
    workers: [],
    kills: 0,
    crowd: n,
    lastWave: opts.lastWave ?? SIM.waveModeWaves,
    bosses: opts.bosses ?? true,
  }
  return { world, state, cache: emptyCache(world) }
}

/** 저장해 둔 상태로 판을 다시 연다 (자동 저장 불러오기) */
export function loadGame(world: World, state: GameState): Game {
  return { world, state, cache: emptyCache(world) }
}

function emptyCache(world: World): Cache {
  const N = world.nav.n * world.nav.n
  return { bar: new Int32Array(N).fill(-1), players: null, structures: null, base: null, walk: new Map(), playerCells: [], dirty: true }
}

/** 캐릭터가 생겨나는 곳: 맵 중심 노드 (막혀 있으면 가장 가까운 열린 칸) */
function startPoint(world: World): Point {
  const x = world.nodeX[world.center] ?? 0
  const y = world.nodeY[world.center] ?? 0
  const c = nearestOpen(world.nav, world.nav.solid, null, x, y, 20)
  return c >= 0 && world.nav.solid[cellOf(world.nav, x, y)] ? cellCenter(world.nav, c, { x: 0, y: 0 }) : { x, y }
}

/** 판 안 연구 비용 (단계마다 growth배, 정수). 티어는 level = 지금 티어 - 1, 더 못 올리면 Infinity */
export function researchCost(item: ResearchItem, level: number): number {
  if (item === 'tier') return SIM.tiers.costs[level] ?? Infinity
  const r = SIM.research[item]
  return Math.round(grow(r.cost, r.growth, level))
}

/** 지금 연구 단계 (티어는 지금 티어 - 1) */
export function researchLevel(p: PlayerState, item: ResearchItem): number {
  return item === 'tier' ? p.tier - 1 : p.research[item]
}

/** 숫자 연구 배율 (+5%씩) */
export const researchMult = (p: PlayerState, item: StatResearch) => 1 + SIM.researchStep * p.research[item]
/** 연구소 퍼센트 배율 (+3%씩) */
export const labMult = (p: PlayerState, item: LabItem) => 1 + SIM.lab.percent * p.lab[item]
/** 연구소 단계 가격 (더 못 올리면 Infinity) */
export const labCost = (level: number) => SIM.lab.costs[level] ?? Infinity

const tierPow = (base: number, tier: number) => grow(1, base, tier - 1)
/** 티어에 따른 가격 (2티어 2배, 3티어 4배) */
export const towerCost = (p: PlayerState) => Math.round(SIM.tower.cost * tierPow(SIM.tiers.price, p.tier))
export const troopCost = (p: PlayerState) => Math.round(SIM.troop.cost * tierPow(SIM.tiers.price, p.tier))
export const towerDamage = (p: PlayerState) => SIM.tower.damage * tierPow(SIM.tiers.power, p.tier) * researchMult(p, 'towerDamage')
export const towerCooldown = (p: PlayerState) => SIM.tower.cooldown / researchMult(p, 'towerRate')
export const troopDamage = (p: PlayerState, tier: number) => SIM.troop.damage * tierPow(SIM.tiers.power, tier) * researchMult(p, 'troopDamage')
export const troopCooldown = (p: PlayerState) => SIM.troop.cooldown / researchMult(p, 'troopRate')
export const troopMaxHp = (tier: number) => SIM.troop.hp * tierPow(SIM.tiers.power, tier)
/** 가게 초당 인컴 (연구·연구소 포함) */
export const storeIncome = (p: PlayerState, kind: StoreKind) => SIM.stores[kind].income * researchMult(p, 'income') * labMult(p, 'income')
export const playerSpeed = (p: PlayerState) => SIM.player.speed * labMult(p, 'speed')
export const captureSeconds = (p: PlayerState) => SIM.player.captureSeconds * (1 - SIM.lab.percent * p.lab.capture)
export const repairRate = (p: PlayerState) => SIM.worker.repairPerSecond * labMult(p, 'repair')
export const freeTroops = (p: PlayerState) => SIM.freeTroops + p.lab.freeTroops * SIM.lab.freeTroops
/** 바리게이트 최대 체력 (레벨·연구·연구소) */
export function barricadeMaxHp(p: PlayerState, level: number): number {
  return SIM.barricade.hp * grow(1, SIM.barricade.levelHp, level - 1) * researchMult(p, 'barricadeHp') * labMult(p, 'barricadeHp')
}
/** 이 바리게이트를 다음 레벨로 올리는 값 (5레벨이면 Infinity) */
export const upgradeCost = (level: number) => SIM.barricade.levelCosts[level - 1] ?? Infinity

/** 보스 숫자: 10·20웨이브. 인피니티 모드는 30, 40…웨이브마다 파이널 보스가 웨이브만큼 강해져 다시 나온다 */
export function bossStats(wave: number): { hp: number; damage: number; cooldown: number; range: number; speed: number } | null {
  const b = SIM.bosses[wave]
  if (b) return b
  if (wave > 20 && wave % 10 === 0) {
    const f = SIM.bosses[20]
    return { ...f, hp: Math.round(grow(f.hp, SIM.monster.hpGrowth, wave - 20)) }
  }
  return null
}

/** 바리게이트 최대 체력을 다시 맞춘다 (연구로 오르면 늘어난 만큼 체력도 더한다) */
function rescaleBarricades(state: GameState, player: number) {
  const p = state.players[player]
  for (const b of state.barricades) {
    if (!b.alive || b.owner !== player) continue
    const max = barricadeMaxHp(p, b.level)
    b.hp += max - b.maxHp
    b.maxHp = max
  }
}

/** 지금 세워 둘 수 있는 바리게이트 수 */
export function barricadeLimit(p: PlayerState): number {
  return SIM.barricade.limit + p.research.barricades
}

export function barricadesUp(state: GameState, player: number): number {
  let n = 0
  for (const b of state.barricades) if (b.alive && b.owner === player) n++
  return n
}

// ── 명령 ──────────────────────────────────────────────────────

const finite = (...v: number[]) => v.every((x) => typeof x === 'number' && Number.isFinite(x))
const inMap = (world: World, x: number, y: number) => x * x + y * y <= world.map.radiusM * world.map.radiusM

/** 명령 하나를 지금 상태에 적용한다. 할 수 없는 명령(돈 부족 등)은 그냥 무시한다. 적용했으면 true */
export function applyCommand(game: Game, cmd: Command): boolean {
  const { world, state } = game
  const p = state.players[cmd.player]
  if (!p || !p.alive || state.phase === 'won' || state.phase === 'lost') return false
  switch (cmd.kind) {
    case 'move': {
      if (!finite(cmd.x, cmd.y) || !inMap(world, cmd.x, cmd.y)) return false
      refresh(game)
      if (!canWalk(game, p, cmd.x, cmd.y)) return false
      p.goal = { x: cmd.x, y: cmd.y }
      p.steer = null
      p.capturing = -1
      p.captureTime = 0
      return true
    }
    case 'steer': {
      const ok = (v: number) => Number.isInteger(v) && v >= -100 && v <= 100
      if (!ok(cmd.x) || !ok(cmd.y)) return false
      p.steer = cmd.x === 0 && cmd.y === 0 ? null : { x: cmd.x, y: cmd.y }
      if (p.steer) p.goal = null
      return true
    }
    case 'capture': {
      const store = world.stores[cmd.store]
      const st = state.stores[cmd.store]
      if (!store || st.owner === cmd.player) return false
      const cost = captureCost(world, state, cmd.player, cmd.store)
      if (p.money < cost) return false
      // 가게 가까이면 그 자리에서, 아니면 가게 앞 길까지 걸어가서 (바리게이트에 막혀 못 가면 안 된다)
      const near = inCaptureRange(world, p, cmd.store)
      const at = storeDoor(world, cmd.store)
      if (!near) {
        refresh(game)
        if (!canWalk(game, p, at.x, at.y)) return false
      }
      p.goal = near ? null : at
      p.capturing = cmd.store
      p.captureTime = 0
      return true
    }
    case 'barricade': {
      if (!finite(cmd.x1, cmd.y1, cmd.x2, cmd.y2)) return false
      const len = Math.sqrt((cmd.x2 - cmd.x1) * (cmd.x2 - cmd.x1) + (cmd.y2 - cmd.y1) * (cmd.y2 - cmd.y1))
      if (len < SIM.barricade.minLength - 0.05 || len > SIM.barricade.maxLength + 0.05) return false
      if (!inMap(world, cmd.x1, cmd.y1) || !inMap(world, cmd.x2, cmd.y2)) return false
      if (p.money < SIM.barricade.cost || barricadesUp(state, cmd.player) >= barricadeLimit(p)) return false
      p.money -= SIM.barricade.cost
      const hp = barricadeMaxHp(p, 1)
      state.barricades.push({ owner: cmd.player, alive: true, x1: cmd.x1, y1: cmd.y1, x2: cmd.x2, y2: cmd.y2, hp, maxHp: hp, calm: 0, level: 1, spent: SIM.barricade.cost })
      game.cache.dirty = true
      return true
    }
    case 'demolish': {
      const b = state.barricades[cmd.barricade]
      if (!b || !b.alive || b.owner !== cmd.player) return false
      b.alive = false
      p.money += Math.floor(b.spent * SIM.barricade.refund)
      game.cache.dirty = true
      return true
    }
    case 'upgrade': {
      const b = state.barricades[cmd.barricade]
      if (!b || !b.alive || b.owner !== cmd.player) return false
      const cost = upgradeCost(b.level)
      if (p.money < cost) return false
      p.money -= cost
      b.spent += cost
      b.level++
      const max = barricadeMaxHp(p, b.level)
      b.hp += max - b.maxHp
      b.maxHp = max
      return true
    }
    case 'tower':
    case 'barracks': {
      const b = state.buildings[cmd.building]
      const cost = cmd.kind === 'tower' ? towerCost(p) : SIM.barracks.cost
      if (!b || b.kind !== 0 || p.money < cost || !inBuildRange(world, p, cmd.building)) return false
      p.money -= cost
      b.kind = cmd.kind === 'tower' ? 1 : 2
      b.owner = cmd.player
      b.hp = cmd.kind === 'tower' ? SIM.tower.hp : SIM.barracks.hp
      b.cooldown = 0
      b.queue = 0
      b.produce = 0
      b.rally = cmd.kind === 'barracks' ? buildingDoor(world, cmd.building) : null
      game.cache.dirty = true
      return true
    }
    case 'troop': {
      const b = state.buildings[cmd.building]
      if (!b || b.kind !== 2 || b.owner !== cmd.player || p.money < troopCost(p)) return false
      p.money -= troopCost(p)
      if (b.queue === 0) b.produce = SIM.troop.buildSeconds
      b.queue++
      return true
    }
    case 'rally': {
      if (!finite(cmd.x, cmd.y) || !inMap(world, cmd.x, cmd.y)) return false
      if (world.nav.solid[cellOf(world.nav, cmd.x, cmd.y)]) return false
      if (cmd.building === -1) {
        if (p.base < 0) return false
        p.baseRally = { x: cmd.x, y: cmd.y }
        return true
      }
      const b = state.buildings[cmd.building]
      if (!b || b.kind !== 2 || b.owner !== cmd.player) return false
      b.rally = { x: cmd.x, y: cmd.y }
      return true
    }
    case 'rallyHome': {
      if (cmd.building === -1) {
        p.baseRally = null
        return true
      }
      const b = state.buildings[cmd.building]
      if (!b || b.kind !== 2 || b.owner !== cmd.player) return false
      b.rally = null
      return true
    }
    case 'research': {
      if (p.base < 0 || (cmd.item !== 'tier' && !STAT_RESEARCH.includes(cmd.item))) return false
      const cost = researchCost(cmd.item, researchLevel(p, cmd.item))
      if (p.money < cost) return false
      p.money -= cost
      if (cmd.item === 'tier') p.tier++
      else p.research[cmd.item]++
      if (cmd.item === 'barricadeHp') rescaleBarricades(state, cmd.player)
      return true
    }
    case 'worker': {
      if (p.base < 0 || state.stores[p.base].owner !== cmd.player || p.money < SIM.worker.cost) return false
      if (workerCount(state, cmd.player) >= SIM.worker.limit) return false
      p.money -= SIM.worker.cost
      const door = storeDoor(world, p.base)
      state.workers.push({ owner: cmd.player, x: door.x, y: door.y, hp: SIM.worker.hp, job: -1, order: -1 })
      return true
    }
    case 'repair': {
      if (!Number.isInteger(cmd.target) || !needsRepair(game, cmd.player, cmd.target)) return false
      let sent = false
      for (const w of state.workers)
        if (w.owner === cmd.player && w.hp > 0) {
          w.order = cmd.target
          w.job = cmd.target
          sent = true
        }
      return sent
    }
  }
}

export function workerCount(state: GameState, player: number): number {
  let n = 0
  for (const w of state.workers) if (w.owner === player && w.hp > 0) n++
  return n
}

/** 고칠 것의 체력과 최대 체력 (내 것이 아니거나 없으면 null) */
export function repairHp(game: Game, player: number, job: number): { hp: number; max: number } | null {
  const { state, world } = game
  if (job >= BUILDING_JOB) {
    const b = state.buildings[job - BUILDING_JOB]
    if (!b || b.owner !== player || (b.kind !== 1 && b.kind !== 2)) return null
    return { hp: b.hp, max: b.kind === 1 ? SIM.tower.hp : SIM.barracks.hp }
  }
  if (job >= STORE_JOB) {
    const s = state.stores[job - STORE_JOB]
    if (!s || s.owner !== player) return null
    return { hp: s.hp, max: SIM.stores[world.stores[job - STORE_JOB].kind].hp }
  }
  const b = state.barricades[job]
  if (!b || !b.alive || b.owner !== player) return null
  return { hp: b.hp, max: b.maxHp }
}

function needsRepair(game: Game, player: number, job: number): boolean {
  if (job < 0) return false
  const r = repairHp(game, player, job)
  return !!r && r.hp < r.max
}

/** 이 가게를 점령하는 값: 첫 점령(본진)과 잃은 가게 되찾기는 공짜 */
export function captureCost(world: World, state: GameState, player: number, store: number): number {
  if (state.players[player].base < 0 || state.stores[store].lost === player) return 0
  return SIM.stores[world.stores[store].kind].captureCost
}

/** 가게 앞 (가게에서 가장 가까운 길 위 점): 점령하러 걸어가는 곳 */
export function storeDoor(world: World, s: number): Point {
  const a = world.stores[s].access
  const out = { x: 0, y: 0 }
  posXY(world, a.e, a.o, out)
  return out
}

/** 건물 앞 길 위 점: 병영 병력이 처음 모이는 곳 */
export function buildingDoor(world: World, b: number): Point {
  const a = world.buildings[b].access
  const out = { x: 0, y: 0 }
  posXY(world, a.e, a.o, out)
  return out
}

// ── 한 틱 ─────────────────────────────────────────────────────

/** 판을 한 틱 진행한다. 이 틱에 넣을 명령을 먼저 적용한다 */
export function step(game: Game, commands: Command[] = []): void {
  const { state } = game
  if (state.phase === 'won' || state.phase === 'lost') return
  for (const c of commands) applyCommand(game, c)
  refresh(game)
  phaseTick(game)
  income(game)
  movePlayers(game)
  refresh(game)
  moveMonsters(game)
  structuresAct(game)
  troopsAct(game)
  workersAct(game)
  cleanup(game)
  state.tick++
}

/** 1번 지도를 다시 만드는 거리 (칸). 캐릭터가 이만큼 움직이면 다시 */
const PLAYER_FIELD_SLACK = 3

/** 바리게이트·건물·캐릭터 위치가 바뀌었으면 길 지도를 다시 만든다 */
function refresh(game: Game) {
  const { world, state, cache } = game
  const nav = world.nav
  const mask = nav.monsterMask
  if (cache.dirty) {
    cache.walk.clear()
    cache.bar.fill(-1)
    state.barricades.forEach((b, i) => {
      if (b.alive) stampSegment(nav, cache.bar, i, b.x1, b.y1, b.x2, b.y2)
    })
    const goals: Array<{ c: number; id: number }> = []
    state.stores.forEach((s, i) => {
      if (s.owner >= 0) structureSeeds(game, i, goals)
    })
    state.buildings.forEach((b, i) => {
      if (b.kind === 1 || b.kind === 2) structureSeeds(game, 100000 + i, goals)
    })
    cache.structures = navField(nav, goals, mask, cache.bar, -1)
    const bases: Array<{ c: number; id: number }> = []
    state.players.forEach((p) => {
      if (p.base >= 0 && state.stores[p.base].owner >= 0) structureSeeds(game, p.base, bases)
    })
    // 본진이 없으면(점령 전) 맵 중심으로 (때리지는 않는다)
    if (bases.length === 0) {
      const s = startPoint(world)
      const c = nearestOpen(nav, mask, null, s.x, s.y, 50)
      if (c >= 0) bases.push({ c, id: -1 })
    }
    cache.base = navField(nav, bases, mask, cache.bar, SIM.nav.barricadePenalty)
  }
  const cells = state.players.map((p) => (p.alive ? cellOf(nav, p.x, p.y) : -1))
  const moved =
    !cache.players ||
    cells.length !== cache.playerCells.length ||
    cells.some((c, i) => {
      const o = cache.playerCells[i]
      if (c < 0 || o < 0) return c !== o
      const dj = Math.abs(Math.floor(c / nav.n) - Math.floor(o / nav.n))
      const di = Math.abs((c % nav.n) - (o % nav.n))
      return di > PLAYER_FIELD_SLACK || dj > PLAYER_FIELD_SLACK
    })
  if (cache.dirty || moved) {
    const goals: Array<{ c: number; id: number }> = []
    state.players.forEach((p, i) => {
      if (p.alive) aroundSeeds(nav, mask, cache.bar, p.x, p.y, SIM.monster.reach + 1, i, goals)
    })
    // 캐릭터는 가까운 몬스터만 쫓는다 (길로 aggro m 안). 먼 몬스터는 건물·본진으로
    cache.players = navField(nav, goals, mask, cache.bar, -1, Math.round((SIM.monster.aggro / nav.cell) * 10))
    cache.playerCells = cells
  }
  cache.dirty = false
}

/** (x, y)에서 r 안의 몬스터가 설 수 있는 칸을 목표로 */
function aroundSeeds(nav: World['nav'], mask: Uint8Array, bar: Int32Array, x: number, y: number, r: number, id: number, out: Array<{ c: number; id: number }>) {
  const k = Math.ceil(r / nav.cell) + 1
  const c0 = cellOf(nav, x, y)
  const j0 = Math.floor(c0 / nav.n)
  const i0 = c0 - j0 * nav.n
  const at = { x: 0, y: 0 }
  for (let dj = -k; dj <= k; dj++)
    for (let di = -k; di <= k; di++) {
      const i = i0 + di
      const j = j0 + dj
      if (i < 0 || j < 0 || i >= nav.n || j >= nav.n) continue
      const c = j * nav.n + i
      if (mask[c] || bar[c] >= 0) continue
      cellCenter(nav, c, at)
      if ((at.x - x) * (at.x - x) + (at.y - y) * (at.y - y) <= r * r) out.push({ c, id })
    }
}

/** 건물(가게: id = 번호, 일반 건물: 100000 + 번호)을 때릴 수 있는 칸: 벽에서 hitRange 안의 열린 칸. 없으면 건물 앞 길 */
function structureSeeds(game: Game, id: number, out: Array<{ c: number; id: number }>) {
  const { world, cache } = game
  const nav = world.nav
  const mask = nav.monsterMask
  const ring = id >= 100000 ? world.buildings[id - 100000].ring : world.stores[id].building?.ring ?? null
  const center = id >= 100000 ? world.buildings[id - 100000] : world.stores[id]
  const r = SIM.monster.hitRange
  const before = out.length
  if (ring) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let k = 0; k < ring.length; k += 2) {
      minX = Math.min(minX, ring[k])
      maxX = Math.max(maxX, ring[k])
      minY = Math.min(minY, ring[k + 1])
      maxY = Math.max(maxY, ring[k + 1])
    }
    const i0 = Math.max(0, Math.floor((minX - r - nav.ox) / nav.cell))
    const i1 = Math.min(nav.n - 1, Math.floor((maxX + r - nav.ox) / nav.cell))
    const j0 = Math.max(0, Math.floor((minY - r - nav.oy) / nav.cell))
    const j1 = Math.min(nav.n - 1, Math.floor((maxY + r - nav.oy) / nav.cell))
    const at = { x: 0, y: 0 }
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const c = j * nav.n + i
        if (mask[c] || cache.bar[c] >= 0) continue
        cellCenter(nav, c, at)
        if (distToRing(ring, at.x, at.y) <= r) out.push({ c, id })
      }
  } else aroundSeeds(nav, mask, cache.bar, center.x, center.y, r, id, out)
  if (out.length === before) {
    const door = id >= 100000 ? buildingDoor(world, id - 100000) : storeDoor(world, id)
    aroundSeeds(nav, mask, cache.bar, door.x, door.y, r, id, out)
  }
}

/** 걸어가는 곳(칸)별 지도 (건물·바리게이트에 막힌다) */
function walkField(game: Game, to: Point): NavField {
  const nav = game.world.nav
  const c = cellOf(nav, to.x, to.y)
  let f = game.cache.walk.get(c)
  if (!f) {
    if (game.cache.walk.size > 64) game.cache.walk.clear()
    f = navField(nav, [{ c, id: 0 }], nav.solid, game.cache.bar, -1)
    game.cache.walk.set(c, f)
  }
  return f
}

/** 지금 자리에서 (x, y)까지 걸어갈 수 있나 */
function canWalk(game: Game, from: Point, x: number, y: number): boolean {
  const nav = game.world.nav
  const f = walkField(game, { x, y })
  return costAt(nav, f, nav.solid, game.cache.bar, cellOf(nav, from.x, from.y)) < INF
}

function phaseTick(game: Game) {
  const { state } = game
  if (state.phase === 'prep' || state.phase === 'rest') {
    state.timer -= DT
    if (state.timer <= 0) startWave(game)
    return
  }
  // 웨이브: 정한 시간에 걸쳐 몬스터를 내보낸다 (살아 있는 수 상한)
  state.timer -= DT
  if (state.toSpawn > 0 || state.bossPending) {
    const total = waveCount(state.wave, state.crowd)
    state.spawnAcc += total / (SIM.wave.spawnSeconds * SIM.tickHz)
    while (state.spawnAcc >= 1 && state.toSpawn > 0 && state.monsters.length < SIM.wave.aliveCap) {
      state.spawnAcc -= 1
      state.toSpawn--
      spawnMonster(game, 0)
    }
    if (state.toSpawn === 0 && state.bossPending && state.monsters.length < SIM.wave.aliveCap) {
      spawnMonster(game, state.bossPending)
      state.bossPending = 0
    }
    if (state.spawnAcc > 1) state.spawnAcc = 1
  } else if (state.timer <= 0 && state.monsters.length > 0 && (state.mode === 'infinity' || state.wave < state.lastWave) && !state.monsters.some((m) => m.boss > 0)) {
    // 시간이 다 됐다: 남은 몬스터는 그대로 두고 다음 웨이브
    startWave(game)
  } else if (state.monsters.length === 0) {
    // 웨이브를 다 막았다
    if (state.mode === 'wave' && state.wave >= state.lastWave) {
      state.phase = 'won'
      return
    }
    state.phase = 'rest'
    state.timer = SIM.restSeconds
  }
}

/** 반복 곱셈 (Math.pow는 기기마다 끝자리가 다를 수 있다) */
function grow(base: number, rate: number, times: number): number {
  let v = base
  for (let i = 0; i < times; i++) v *= rate
  return v
}

export const waveCount = (wave: number, crowd: number) => Math.round(grow(SIM.wave.firstCount, SIM.wave.countGrowth, wave - 1) * crowd)
export const monsterHp = (wave: number) => Math.round(grow(SIM.monster.hp, SIM.monster.hpGrowth, wave - 1))

function startWave(game: Game) {
  const { state, world } = game
  state.wave++
  state.phase = 'wave'
  state.toSpawn = waveCount(state.wave, state.crowd)
  state.spawnAcc = 0
  state.timer = SIM.wave.maxSeconds
  state.bossPending = state.bosses && bossStats(state.wave) ? state.wave : 0
  // 스폰 구역: 웨이브가 지날수록 늘어난다. 새 구역은 외곽 노드에서 난수로
  const want = Math.min(SIM.wave.zonesFirst + (state.wave - 1) * SIM.wave.zonesPerWave, world.entries.length)
  while (state.zones.length < want) {
    const left = world.entries.filter((v) => !state.zones.includes(v))
    state.zones.push(left[randomInt(state, left.length)])
  }
}

function spawnMonster(game: Game, boss: number) {
  const { state, world, cache } = game
  if (state.zones.length === 0) return
  const node = state.zones[state.zoneTurn % state.zones.length]
  state.zoneTurn++
  // 외곽 길 끝에서 조금 안쪽 열린 칸
  let x = world.nodeX[node]
  let y = world.nodeY[node]
  const r = world.map.radiusM - 3
  const d = Math.sqrt(x * x + y * y)
  if (d > r) {
    x = (x * r) / d
    y = (y * r) / d
  }
  const c = nearestOpen(world.nav, world.nav.monsterMask, cache.bar, x, y, 10)
  if (c >= 0) cellCenter(world.nav, c, scratch)
  else {
    scratch.x = x
    scratch.y = y
  }
  // 한 자리에 겹치지 않게 칸 안에서 조금씩 비킨다
  const jx = (randomInt(state, 101) - 50) / 100
  const jy = (randomInt(state, 101) - 50) / 100
  const b = boss ? bossStats(boss) : null
  state.monsters.push({ x: scratch.x + jx, y: scratch.y + jy, hp: b ? b.hp : monsterHp(state.wave), cooldown: 0, boss })
}

function income(game: Game) {
  const { state, world } = game
  if (state.phase === 'prep' && state.players.every((p) => p.base < 0)) return
  state.stores.forEach((s, i) => {
    if (s.owner >= 0) state.players[s.owner].money += storeIncome(state.players[s.owner], world.stores[i].kind) * DT
  })
}

/** 가게 가운데 점에서 captureRange 안이거나, 가게 벽 가까이, 또는 가게 앞 길 점에 닿았으면 점령할 수 있다 */
export function inCaptureRange(world: World, p: Point, store: number): boolean {
  const s = world.stores[store]
  const r = SIM.player.captureRange
  if (dist2(p.x, p.y, s.x, s.y) <= r * r) return true
  if (s.building && distToRing(s.building.ring, p.x, p.y) <= SIM.player.captureWallRange) return true
  const door = storeDoor(world, store)
  return dist2(p.x, p.y, door.x, door.y) <= ACCESS_REACH_M * ACCESS_REACH_M
}
const ACCESS_REACH_M = 10

/** 타워·병영을 지을 만큼 건물 가까이 있나 (윤곽을 모르면 가운데 점에서 buildRange + 10m) */
export function inBuildRange(world: World, p: Point, building: number): boolean {
  const w = world.buildings[building]
  if (!w) return false
  const r = SIM.player.buildRange
  if (w.ring) return distToRing(w.ring, p.x, p.y) <= r
  return dist2(p.x, p.y, w.x, w.y) <= (r + 10) * (r + 10)
}

/** 조이스틱: 그 방향으로 자유롭게 걷는다 (맵 원 안에서). 건물 벽과 바리게이트는 뚫지 못한다 */
function freeMove(game: Game, p: PlayerState, dist: number) {
  const { world } = game
  const st = p.steer!
  const l = Math.sqrt(st.x * st.x + st.y * st.y)
  let nx = p.x + (st.x / l) * dist
  let ny = p.y + (st.y / l) * dist
  const r = world.map.radiusM
  const d2 = nx * nx + ny * ny
  if (d2 > r * r) {
    const k = r / Math.sqrt(d2)
    nx *= k
    ny *= k
  }
  // 막히면 벽을 따라 미끄러진다 (x만, y만 움직여 본다)
  if (tryMove(game, p, nx, ny)) return
  if (nx !== p.x && tryMove(game, p, nx, p.y)) return
  if (ny !== p.y) tryMove(game, p, p.x, ny)
}

/** (nx, ny)로 갈 수 있으면 간다: 건물 벽 안, 바리게이트 너머는 못 간다 */
function tryMove(game: Game, p: PlayerState, nx: number, ny: number): boolean {
  const { world, state } = game
  if (inWall(world, nx, ny) && !inWall(world, p.x, p.y)) return false
  const rad = SIM.player.radius
  for (const b of state.barricades) {
    if (!b.alive) continue
    if (crosses(p.x, p.y, nx, ny, b.x1, b.y1, b.x2, b.y2)) return false
    const dNew = distToSeg(nx, ny, b.x1, b.y1, b.x2, b.y2)
    if (dNew < rad && dNew < distToSeg(p.x, p.y, b.x1, b.y1, b.x2, b.y2)) return false
  }
  p.x = nx
  p.y = ny
  return true
}

/** 선분 a-b와 c-d가 서로 가로지르나 */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

/**
 * 칸 지도를 따라 한 걸음. 목표 칸에 닿으면 목표 점으로 곧장.
 * 나아갈 수 없으면(길이 막힘) false. 닿았으면 'arrived'
 */
function walkStep(game: Game, u: Point, to: Point, dist: number): boolean | 'arrived' {
  const nav = game.world.nav
  const bar = game.cache.bar
  const f = walkField(game, to)
  const c = cellOf(nav, u.x, u.y)
  const cost = costAt(nav, f, nav.solid, bar, c)
  if (cost >= INF) return false
  let tx = to.x
  let ty = to.y
  if (cost > 14) {
    const nc = downhill(nav, f, nav.solid, bar, c, false)
    if (nc < 0) return false
    cellCenter(nav, nc, scratch)
    tx = scratch.x
    ty = scratch.y
  }
  const dx = tx - u.x
  const dy = ty - u.y
  const d = Math.sqrt(dx * dx + dy * dy)
  if (d <= dist) {
    if (tx === to.x && ty === to.y) {
      u.x = to.x
      u.y = to.y
      return 'arrived'
    }
    moveOnGrid(game, u, tx, ty, nav.solid)
    return true
  }
  moveOnGrid(game, u, u.x + (dx / d) * dist, u.y + (dy / d) * dist, nav.solid)
  return true
}

/** 칸이 열려 있으면 간다 (막히면 x만·y만 미끄러진다). 지금 칸이 막혀 있으면 빠져나가는 건 된다 */
function moveOnGrid(game: Game, u: Point, nx: number, ny: number, mask: Uint8Array): boolean {
  const nav = game.world.nav
  const bar = game.cache.bar
  const here = cellOf(nav, u.x, u.y)
  const ok = (x: number, y: number) => {
    const c = cellOf(nav, x, y)
    return c === here || (!mask[c] && bar[c] < 0)
  }
  if (ok(nx, ny)) {
    u.x = nx
    u.y = ny
    return true
  }
  if (ok(nx, u.y)) {
    u.x = nx
    return true
  }
  if (ok(u.x, ny)) {
    u.y = ny
    return true
  }
  return false
}

function movePlayers(game: Game) {
  const { state, world } = game
  state.players.forEach((p, i) => {
    if (!p.alive) return
    if (p.steer) freeMove(game, p, playerSpeed(p) * DT)
    else if (p.goal) {
      const r = walkStep(game, p, p.goal, playerSpeed(p) * DT)
      if (r === 'arrived') p.goal = null
      else if (r === false) {
        // 바리게이트가 생겨 갈 수 없게 되면 그만 간다
        p.goal = null
        if (p.capturing >= 0 && !inCaptureRange(world, p, p.capturing)) p.capturing = -1
      }
    }
    if (p.capturing < 0) return
    const s = p.capturing
    if (!inCaptureRange(world, p, s)) {
      // 아직 걸어가는 중이면 기다리고, 아니면(조이스틱으로 벗어남) 점령을 멈춘다
      p.captureTime = 0
      if (!p.goal) p.capturing = -1
      return
    }
    p.goal = null
    p.captureTime += DT
    if (p.captureTime + 1e-9 < captureSeconds(p)) return
    const kind: StoreKind = world.stores[s].kind
    const cost = captureCost(world, state, i, s)
    if (p.money >= cost && state.stores[s].owner !== i) {
      p.money -= cost
      state.stores[s].owner = i
      state.stores[s].hp = SIM.stores[kind].hp
      state.stores[s].lost = -1
      if (p.base < 0 || state.stores[p.base].owner !== i) {
        p.base = s
        const door = storeDoor(world, s)
        for (let k = 0; k < freeTroops(p); k++) state.troops.push(newTroop(i, door, -1 - s, 1))
      }
      game.cache.dirty = true
    }
    p.capturing = -1
    p.captureTime = 0
  })
}

function newTroop(owner: number, at: Point, home: number, tier: number): TroopState {
  return { owner, x: at.x, y: at.y, hp: troopMaxHp(tier), cooldown: 0, home, tier }
}

const scratch = { x: 0, y: 0 }

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by)

/**
 * 몬스터: 가는 길에 마주친 병력·캐릭터를 먼저 때리고, 아니면 목표 순서대로 간다
 *  1 바리게이트 밖에 나온 캐릭터 (길로 aggro m 안이면) → 2 막히지 않은 건물(본진·가게·타워·병영) → 3 다 막혔으면 본진 가는 길의 바리게이트
 * 보스는 사거리 안의 가장 가까운 것(건물·바리게이트·병력·캐릭터)을 먼저 쏜다.
 * 몬스터끼리는 겹치지 않게 밀어낸다 (바리게이트 앞에 나란히 붙고, 뒤는 줄을 선다).
 */
function moveMonsters(game: Game) {
  const { state, world, cache } = game
  const nav = world.nav
  const mask = nav.monsterMask
  const bar = cache.bar
  // 때릴 수 있는 유닛 위치
  const unitXY: number[] = []
  const unitRef: UnitRef[] = []
  state.players.forEach((p, i) => {
    if (!p.alive) return
    unitXY.push(p.x, p.y)
    unitRef.push({ kind: 'player', i })
  })
  state.troops.forEach((t, i) => {
    unitXY.push(t.x, t.y)
    unitRef.push({ kind: 'troop', i })
  })
  state.workers.forEach((w, i) => {
    unitXY.push(w.x, w.y)
    unitRef.push({ kind: 'worker', i })
  })
  const reach2 = SIM.monster.reach * SIM.monster.reach
  crowdBuckets(game)
  for (const m of state.monsters) {
    if (m.hp <= 0) continue
    m.cooldown -= DT
    const boss = m.boss ? bossStats(m.boss) : null
    const damage = boss ? boss.damage : SIM.monster.damage
    const cooldown = boss ? boss.cooldown : SIM.monster.cooldown

    // 보스는 사거리 안 가장 가까운 것을 쏘면서도 계속 다가온다 (멀리 서서 쏘기만 하면 병력이 닿지 않아 판이 끝나지 않는다)
    if (boss) bossShoot(game, m, boss.range, unitXY, unitRef)

    // 근처 병력·캐릭터
    let hit = -1
    let hitD = reach2
    for (let k = 0; k < unitRef.length; k++) {
      const d = dist2(m.x, m.y, unitXY[k * 2], unitXY[k * 2 + 1])
      if (d <= hitD) {
        hitD = d
        hit = k
      }
    }
    if (hit >= 0) {
      if (m.cooldown <= 0) {
        damageUnit(game, unitRef[hit], damage)
        m.cooldown = cooldown
        if (!boss) fx(game, 'melee', m, m.x, m.y, unitXY[hit * 2], unitXY[hit * 2 + 1])
      }
      continue
    }

    // 목표 고르기: 닿을 수 있는 첫 지도
    const c = cellOf(nav, m.x, m.y)
    let field = cache.players!
    let k = costAt(nav, field, mask, bar, c)
    if (k >= INF) {
      field = cache.structures!
      k = costAt(nav, field, mask, bar, c)
      if (k >= INF) {
        field = cache.base!
        k = costAt(nav, field, mask, bar, c)
      }
    }
    if (k >= INF) continue
    const speed = (boss ? boss.speed : SIM.monster.speed) * DT
    // 목표 칸 안: 캐릭터에게 곧장 가거나, 건물을 때린다
    if (k === 0 && !mask[c] && bar[c] < 0) {
      if (field === cache.players) {
        const p = state.players[field.goal[c]]
        if (p) stepToward(game, m, p.x, p.y, speed)
      } else if (m.cooldown <= 0 && field.goal[c] >= 0) {
        damageStructure(game, field.goal[c], damage)
        m.cooldown = cooldown
        if (!boss) {
          const at = structureXY(game, field.goal[c])
          fx(game, 'melee', m, m.x, m.y, at.x, at.y)
        }
      }
      continue
    }
    const nc = downhill(nav, field, mask, bar, c, field === cache.base)
    if (nc < 0) continue
    // 다 막혀 바리게이트로 가는 길: 바리게이트에 닿으면 때린다
    if (bar[nc] >= 0) {
      const b = state.barricades[bar[nc]]
      if (distToSeg(m.x, m.y, b.x1, b.y1, b.x2, b.y2) <= SIM.monster.hitRange) {
        if (m.cooldown <= 0) {
          damageBarricade(game, bar[nc], damage)
          m.cooldown = cooldown
          if (!boss) {
            const at = closestOnSeg(m.x, m.y, b.x1, b.y1, b.x2, b.y2)
            fx(game, 'melee', m, m.x, m.y, at.x, at.y)
          }
        }
        continue
      }
    }
    cellCenter(nav, nc, scratch)
    stepToward(game, m, scratch.x, scratch.y, speed)
  }
  // 여러 번 밀어 겹침을 푼다 (앞이 막혀 뒤에서 미는 몬스터도 겹치지 않게)
  for (let k = 0; k < SEPARATE_PASSES; k++) separate(game)
}
const SEPARATE_PASSES = 3

/** 이번 틱 몬스터 자리 (칸 → 몬스터 번호들). 걸을 때 앞 몬스터에 파고들지 않게 본다 */
let buckets = new Map<number, number[]>()
function crowdBuckets(game: Game) {
  const nav = game.world.nav
  buckets = new Map()
  game.state.monsters.forEach((m, i) => {
    const c = cellOf(nav, m.x, m.y)
    let list = buckets.get(c)
    if (!list) buckets.set(c, (list = []))
    list.push(i)
  })
}

/** (x, y)가 다른 몬스터와 spacing보다 가까워지면서 더 다가가는 자리인가 */
function bumps(game: Game, self: MonsterState, x: number, y: number): boolean {
  const nav = game.world.nav
  const ms = game.state.monsters
  const sp2 = SIM.monster.spacing * SIM.monster.spacing
  const c = cellOf(nav, x, y)
  const j0 = Math.floor(c / nav.n)
  const i0 = c - j0 * nav.n
  for (let dj = -1; dj <= 1; dj++)
    for (let di = -1; di <= 1; di++) {
      const list = buckets.get((j0 + dj) * nav.n + (i0 + di))
      if (!list) continue
      for (const k of list) {
        const o = ms[k]
        if (o === self || o.hp <= 0) continue
        const dNew = dist2(x, y, o.x, o.y)
        if (dNew < sp2 && dNew < dist2(self.x, self.y, o.x, o.y)) return true
      }
    }
  return false
}

/** 몬스터 한 걸음 (몬스터가 못 가는 칸·바리게이트 칸, 앞 몬스터 쪽으로는 안 간다. 막히면 옆으로 비켜 본다) */
function stepToward(game: Game, m: MonsterState, tx: number, ty: number, dist: number) {
  const dx = tx - m.x
  const dy = ty - m.y
  const d = Math.sqrt(dx * dx + dy * dy)
  if (d < 1e-9) return
  const s = d < dist ? d : dist
  const ux = (dx / d) * s
  const uy = (dy / d) * s
  const mask = game.world.nav.monsterMask
  // 곧장, 비스듬히 오른쪽·왼쪽, 옆으로 (앞이 막히면 옆으로 퍼진다)
  const tries = [
    [ux, uy],
    [(ux + uy) * 0.7, (uy - ux) * 0.7],
    [(ux - uy) * 0.7, (uy + ux) * 0.7],
    [uy, -ux],
    [-uy, ux],
  ]
  for (const [ax, ay] of tries) {
    if (bumps(game, m, m.x + ax, m.y + ay)) continue
    if (moveOnGrid(game, m, m.x + ax, m.y + ay, mask)) return
  }
}

/** 몬스터끼리 spacing보다 가까우면 서로 밀어낸다 (정해진 순서로 한 번) */
function separate(game: Game) {
  const { state, world } = game
  const nav = world.nav
  const ms = state.monsters
  const sp = SIM.monster.spacing
  const buckets = new Map<number, number[]>()
  for (let i = 0; i < ms.length; i++) {
    if (ms[i].hp <= 0) continue
    const c = cellOf(nav, ms[i].x, ms[i].y)
    let list = buckets.get(c)
    if (!list) buckets.set(c, (list = []))
    list.push(i)
  }
  const mask = nav.monsterMask
  for (let i = 0; i < ms.length; i++) {
    const a = ms[i]
    if (a.hp <= 0) continue
    const c = cellOf(nav, a.x, a.y)
    const j0 = Math.floor(c / nav.n)
    const i0 = c - j0 * nav.n
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const list = buckets.get((j0 + dj) * nav.n + (i0 + di))
        if (!list) continue
        for (const k of list) {
          if (k <= i) continue
          const b = ms[k]
          let dx = b.x - a.x
          let dy = b.y - a.y
          let d2 = dx * dx + dy * dy
          if (d2 >= sp * sp) continue
          if (d2 < 1e-8) {
            // 같은 자리: 번호로 정한 방향으로
            dx = (k & 1) === 0 ? 0.01 : -0.01
            dy = (k & 2) === 0 ? 0.01 : -0.01
            d2 = dx * dx + dy * dy
          }
          const d = Math.sqrt(d2)
          const push = (sp - d) / 2
          const ux = (dx / d) * push
          const uy = (dy / d) * push
          // 한쪽이 벽·바리게이트에 막히면 다른 쪽이 다 비킨다
          const aMoved = moveOnGrid(game, a, a.x - ux, a.y - uy, mask)
          const bMoved = moveOnGrid(game, b, b.x + ux * (aMoved ? 1 : 2), b.y + uy * (aMoved ? 1 : 2), mask)
          if (!bMoved && aMoved) moveOnGrid(game, a, a.x - ux, a.y - uy, mask)
        }
      }
  }
}

function bossShoot(game: Game, m: MonsterState, range: number, unitXY: number[], unitRef: UnitRef[]): boolean {
  const { state, world } = game
  const r2 = range * range
  let best = r2
  let target: (() => void) | null = null
  const tp = { x: 0, y: 0 }
  const boss = bossStats(m.boss)!
  for (let k = 0; k < unitRef.length; k++) {
    const d = dist2(m.x, m.y, unitXY[k * 2], unitXY[k * 2 + 1])
    if (d <= best) {
      best = d
      const ref = unitRef[k]
      target = () => damageUnit(game, ref, boss.damage)
      tp.x = unitXY[k * 2]
      tp.y = unitXY[k * 2 + 1]
    }
  }
  state.stores.forEach((s, i) => {
    if (s.owner < 0) return
    const d = dist2(m.x, m.y, world.stores[i].x, world.stores[i].y)
    if (d <= best) {
      best = d
      target = () => damageStructure(game, i, boss.damage)
      tp.x = world.stores[i].x
      tp.y = world.stores[i].y
    }
  })
  state.buildings.forEach((b, i) => {
    if (b.kind !== 1 && b.kind !== 2) return
    const d = dist2(m.x, m.y, world.buildings[i].x, world.buildings[i].y)
    if (d <= best) {
      best = d
      target = () => damageStructure(game, 100000 + i, boss.damage)
      tp.x = world.buildings[i].x
      tp.y = world.buildings[i].y
    }
  })
  state.barricades.forEach((b, i) => {
    if (!b.alive) return
    const ds = distToSeg(m.x, m.y, b.x1, b.y1, b.x2, b.y2)
    const d = ds * ds
    if (d <= best) {
      best = d
      target = () => damageBarricade(game, i, boss.damage)
      const at = closestOnSeg(m.x, m.y, b.x1, b.y1, b.x2, b.y2)
      tp.x = at.x
      tp.y = at.y
    }
  })
  if (!target) return false
  if (m.cooldown <= 0) {
    ;(target as () => void)()
    m.cooldown = boss.cooldown
    fx(game, 'boss', m, m.x, m.y, tp.x, tp.y)
  }
  return true
}

interface UnitRef {
  kind: 'player' | 'troop' | 'worker'
  i: number
}

function damageUnit(game: Game, ref: UnitRef, damage: number) {
  const { state } = game
  if (ref.kind === 'troop') {
    state.troops[ref.i].hp -= damage
    return
  }
  if (ref.kind === 'worker') {
    state.workers[ref.i].hp -= damage
    return
  }
  const p = state.players[ref.i]
  p.hp -= damage
  if (p.hp <= 0 && p.alive) {
    p.alive = false
    p.hp = 0
    game.cache.dirty = true
    // 혼자면 끝. 둘이면 남은 사람이 버틴다
    if (state.players.every((q) => !q.alive)) state.phase = 'lost'
  }
}

/** id: 가게 번호, 또는 100000 + 일반 건물 번호 */
function damageStructure(game: Game, id: number, damage: number) {
  const { state } = game
  if (id >= 100000) {
    const b = state.buildings[id - 100000]
    if (b.kind !== 1 && b.kind !== 2) return
    b.hp -= damage
    if (b.hp <= 0) {
      // 무너진 건물에는 다시 짓지 못한다
      b.kind = 3
      b.owner = -1
      b.hp = 0
      b.queue = 0
      b.rally = null
      game.cache.dirty = true
    }
    return
  }
  const s = state.stores[id]
  if (s.owner < 0) return
  s.hp -= damage
  if (s.hp <= 0) {
    const owner = s.owner
    // 회색으로 돌아가 인컴이 끊긴다. 옛 주인은 다시 들어가면 공짜로 되찾는다
    s.owner = -1
    s.lost = owner
    s.hp = 0
    game.cache.dirty = true
    // 본진이 무너지면 판이 끝난다
    if (state.players[owner].base === id) state.phase = 'lost'
  }
}

function damageBarricade(game: Game, i: number, damage: number) {
  const b = game.state.barricades[i]
  if (!b.alive) return
  b.hp -= damage
  b.calm = 0
  if (b.hp <= 0) {
    b.alive = false
    b.hp = 0
    game.cache.dirty = true
  }
}

/** 타워 사격, 병영 생산, 바리게이트 자동 회복 */
function structuresAct(game: Game) {
  const { state, world } = game
  state.buildings.forEach((b, i) => {
    if (b.kind === 1) {
      b.cooldown -= DT
      if (b.cooldown > 0) return
      const t = nearestMonster(state, world.buildings[i].x, world.buildings[i].y, SIM.tower.range)
      if (t >= 0) {
        const p = state.players[b.owner]
        const mt = state.monsters[t]
        fx(game, 'tower', b, world.buildings[i].x, world.buildings[i].y, mt.x, mt.y)
        hitMonster(game, t, towerDamage(p), b.owner)
        b.cooldown = towerCooldown(p)
      }
    } else if (b.kind === 2 && b.queue > 0) {
      b.produce -= DT
      if (b.produce <= 0) {
        b.queue--
        state.troops.push(newTroop(b.owner, buildingDoor(world, i), i, state.players[b.owner].tier))
        b.produce = b.queue > 0 ? SIM.troop.buildSeconds : 0
      }
    }
  })
  for (const b of state.barricades) {
    if (!b.alive) continue
    b.calm += DT
    if (b.hp < b.maxHp && b.calm >= SIM.barricade.regenDelay)
      b.hp = Math.min(b.maxHp, b.hp + b.maxHp * SIM.barricade.regenPerSecond * researchMult(state.players[b.owner], 'regen') * DT)
  }
}

function nearestMonster(state: GameState, x: number, y: number, range: number): number {
  let best = range * range
  let hit = -1
  for (let k = 0; k < state.monsters.length; k++) {
    const m = state.monsters[k]
    if (m.hp <= 0) continue
    const d = dist2(x, y, m.x, m.y)
    if (d <= best) {
      best = d
      hit = k
    }
  }
  return hit
}

function hitMonster(game: Game, k: number, damage: number, owner: number) {
  const { state } = game
  const m = state.monsters[k]
  m.hp -= damage
  if (m.hp <= 0) {
    state.kills++
    if (owner >= 0) state.players[owner].money += SIM.killReward
  }
}

/** 병력: 사거리 안 몬스터를 쏘고, 없으면 모이는 곳으로 */
function troopsAct(game: Game) {
  const { state } = game
  for (const t of state.troops) {
    if (t.hp <= 0) continue
    t.cooldown -= DT
    const k = nearestMonster(state, t.x, t.y, SIM.troop.range)
    if (k >= 0) {
      if (t.cooldown <= 0) {
        const p = state.players[t.owner]
        fx(game, 'troop', t, t.x, t.y, state.monsters[k].x, state.monsters[k].y)
        hitMonster(game, k, troopDamage(p, t.tier), t.owner)
        t.cooldown = troopCooldown(p)
      }
      continue
    }
    const home = troopHome(game, t)
    if (home && dist2(t.x, t.y, home.x, home.y) > 1) walkStep(game, t, home, SIM.troop.speed * DT)
  }
}

/** 병력이 모이는 곳: 병영의 rally, 본진 무료 병력은 본진 앞 */
function troopHome(game: Game, t: TroopState): Point | null {
  const { state, world } = game
  if (t.home >= 0) return state.buildings[t.home].rally ?? buildingDoor(world, t.home)
  const store = -1 - t.home
  const rally = state.players[t.owner]?.baseRally
  if (rally) return rally
  return world.stores[store] ? storeDoor(world, store) : null
}

/**
 * 작업자: '여기 수리'로 보낸 곳 → 고치던 것 → 가장 가까운 다친 것(걸어갈 수 있는 것) 순서로 가서 고친다.
 * 고칠 게 없으면 본진 앞에서 기다린다. 몬스터에게 맞으면 쓰러진다 (바리게이트 밖으로 나가면 위험)
 */
function workersAct(game: Game) {
  const { state, world } = game
  for (const w of state.workers) {
    if (w.hp <= 0) continue
    if (w.order >= 0 && !needsRepair(game, w.owner, w.order)) w.order = -1
    if (w.order >= 0) w.job = w.order
    if (!needsRepair(game, w.owner, w.job)) w.job = pickJob(game, w)
    const speed = SIM.worker.speed * DT
    if (w.job < 0) {
      const base = state.players[w.owner].base
      if (base < 0) continue
      const home = storeDoor(world, base)
      if (dist2(w.x, w.y, home.x, home.y) > 4) walkStep(game, w, home, speed)
      continue
    }
    const at = jobSpot(game, w, w.job)
    if (at.reached) {
      const r = repairHp(game, w.owner, w.job)!
      const hp = Math.min(r.max, r.hp + repairRate(state.players[w.owner]) * DT)
      setRepairHp(game, w.job, hp)
      if (game.fx && state.tick % 5 === 0) {
        const j = w.job
        const tgt =
          j >= BUILDING_JOB
            ? world.buildings[j - BUILDING_JOB]
            : j >= STORE_JOB
              ? world.stores[j - STORE_JOB]
              : (() => {
                  const b = state.barricades[j]
                  return closestOnSeg(w.x, w.y, b.x1, b.y1, b.x2, b.y2)
                })()
        fx(game, 'repair', w, w.x, w.y, tgt.x, tgt.y)
      }
      continue
    }
    // 갈 수 없게 됐으면(바리게이트에 막힘) 내려놓고 다음 틱에 다른 걸 찾는다
    if (walkStep(game, w, at, speed) === false) {
      if (w.order === w.job) w.order = -1
      w.job = -1
    }
  }
}

/** 가장 가까운 다친 것 중 걸어갈 수 있는 것 (없으면 -1). 다른 작업자가 고치는 것도 같이 고친다 */
function pickJob(game: Game, w: WorkerState): number {
  const { state, world } = game
  const cand: Array<{ job: number; d: number }> = []
  state.barricades.forEach((b, i) => {
    if (b.alive && b.owner === w.owner && b.hp < b.maxHp) {
      const d = distToSeg(w.x, w.y, b.x1, b.y1, b.x2, b.y2)
      cand.push({ job: i, d: d * d })
    }
  })
  state.stores.forEach((s, i) => {
    if (s.owner === w.owner && s.hp < SIM.stores[world.stores[i].kind].hp) cand.push({ job: STORE_JOB + i, d: dist2(w.x, w.y, world.stores[i].x, world.stores[i].y) })
  })
  state.buildings.forEach((b, i) => {
    if (b.owner === w.owner && needsRepair(game, w.owner, BUILDING_JOB + i)) cand.push({ job: BUILDING_JOB + i, d: dist2(w.x, w.y, world.buildings[i].x, world.buildings[i].y) })
  })
  cand.sort((a, b) => a.d - b.d || a.job - b.job)
  for (const c of cand) {
    const at = jobSpot(game, w, c.job)
    if (at.reached || canWalk(game, w, at.x, at.y)) return c.job
  }
  return -1
}

/** 고치러 갈 자리와, 이미 닿았는지 */
function jobSpot(game: Game, w: Point, job: number): Point & { reached: boolean } {
  const { state, world } = game
  const reach = SIM.worker.reach
  if (job < STORE_JOB) {
    // 바리게이트: 선에서 가장 가까운 점의, 작업자 쪽으로 조금 떨어진 곳
    const b = state.barricades[job]
    const dx = b.x2 - b.x1
    const dy = b.y2 - b.y1
    const l2 = dx * dx + dy * dy
    let t = l2 > 0 ? ((w.x - b.x1) * dx + (w.y - b.y1) * dy) / l2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const qx = b.x1 + dx * t
    const qy = b.y1 + dy * t
    const ox = w.x - qx
    const oy = w.y - qy
    const d = Math.sqrt(ox * ox + oy * oy)
    if (d <= reach) return { x: w.x, y: w.y, reached: true }
    const l = Math.sqrt(l2)
    // 선의 법선 중 작업자 쪽
    let nx = l > 0 ? -dy / l : 1
    let ny = l > 0 ? dx / l : 0
    if (nx * ox + ny * oy < 0) {
      nx = -nx
      ny = -ny
    }
    // 3m 떨어지면 바리게이트 칸(선에서 1.5m 안)에 걸리지 않는다. 건물 칸이면 가까운 열린 칸으로
    const spot = { x: qx + nx * 3, y: qy + ny * 3 }
    const open = nearestOpen(world.nav, world.nav.solid, game.cache.bar, spot.x, spot.y, 3)
    if (open >= 0 && open !== cellOf(world.nav, spot.x, spot.y)) cellCenter(world.nav, open, spot)
    return { ...spot, reached: false }
  }
  const store = job < BUILDING_JOB
  const i = store ? job - STORE_JOB : job - BUILDING_JOB
  const ring = store ? (world.stores[i].building?.ring ?? null) : world.buildings[i].ring
  if (ring === null) {
    const door = store ? storeDoor(world, i) : buildingDoor(world, i)
    return { x: door.x, y: door.y, reached: dist2(w.x, w.y, door.x, door.y) <= reach * reach }
  }
  if (distToRing(ring, w.x, w.y) <= reach) return { x: w.x, y: w.y, reached: true }
  // 벽에서 작업자 쪽으로 가장 가까운 점의 조금 바깥 (건물·바리게이트 칸이면 가까운 열린 칸)
  let qx = ring[0]
  let qy = ring[1]
  let best = Infinity
  for (let k = 0, j = ring.length - 2; k < ring.length; j = k, k += 2) {
    const ax = ring[j]
    const ay = ring[j + 1]
    const dx = ring[k] - ax
    const dy = ring[k + 1] - ay
    const l2 = dx * dx + dy * dy
    let t = l2 > 0 ? ((w.x - ax) * dx + (w.y - ay) * dy) / l2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const d = dist2(w.x, w.y, ax + dx * t, ay + dy * t)
    if (d < best) {
      best = d
      qx = ax + dx * t
      qy = ay + dy * t
    }
  }
  const l = Math.sqrt(best)
  const spot = { x: qx + ((w.x - qx) / l) * 2.5, y: qy + ((w.y - qy) / l) * 2.5 }
  const nav = world.nav
  const open = nearestOpen(nav, nav.solid, game.cache.bar, spot.x, spot.y, 4)
  if (open >= 0 && open !== cellOf(nav, spot.x, spot.y)) cellCenter(nav, open, spot)
  return { ...spot, reached: false }
}

function setRepairHp(game: Game, job: number, hp: number) {
  const { state } = game
  if (job >= BUILDING_JOB) state.buildings[job - BUILDING_JOB].hp = hp
  else if (job >= STORE_JOB) state.stores[job - STORE_JOB].hp = hp
  else state.barricades[job].hp = hp
}

/** 쓰러진 몬스터·병력·작업자 치우기 (순서를 지키며) */
function cleanup(game: Game) {
  const { state } = game
  if (state.workers.some((w) => w.hp <= 0)) state.workers = state.workers.filter((w) => w.hp > 0)
  if (state.monsters.some((m) => m.hp <= 0)) state.monsters = state.monsters.filter((m) => m.hp > 0)
  if (state.troops.some((t) => t.hp <= 0)) state.troops = state.troops.filter((t) => t.hp > 0)
}
