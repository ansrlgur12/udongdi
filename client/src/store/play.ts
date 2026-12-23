import { create } from 'zustand'
import type { LatLng, StoreKind } from '@udongdi/shared/types'
import {
  buildingDoor,
  applyCommand,
  barricadeLimit,
  barricadesUp,
  buildWorld,
  BUILDING_JOB,
  STORE_JOB,
  workerCount,
  captureCost,
  cellOf,
  createGame,
  DT,
  edgeDir,
  inBuildRange,
  inCaptureRange,
  nearestPos,
  researchCost,
  researchLevel,
  researchMult,
  bossStats,
  storeIncome,
  towerCost,
  towerDamage,
  towerCooldown,
  troopCost,
  troopDamage,
  upgradeCost,
  captureSeconds,
  loadGame,
  SIM,
  type LabItem,
  type Mode,
  type ResearchItem,
  step,
  type Command,
  type Game,
  type GameState,
  type World,
} from '@udongdi/shared/sim'
import { fetchDefenseMap } from '../api/map'
import { clearSave, writeSave, type SaveFile } from '../lib/saveGame'
import { buildingRing, buildingUnder, insideRing } from '../map/buildingOutline'

/**
 * 4단계 첫 플레이판: 고른 동네에서 한 판을 돌린다.
 * 판 계산은 shared/sim이 하고, 여기는 화면 입력(조이스틱, 탭)을 명령(Command)으로 바꿔 넣고, 틱을 돌리고, 화면에 보일 값을 꺼낸다.
 *  - 조이스틱: 캐릭터가 그 방향으로 걷는다 (steer 명령)
 *  - 탭: 탭한 것(가게·건물·바리게이트·땅)에 할 수 있는 일을 화면 가운데 메뉴로 띄운다. 고르면 그때 명령을 넣는다
 *  - 바리게이트: 땅을 탭 → 놓기 → 자리(탭)·방향·길이를 맞추고 놓는다
 * 범위: 본진 점령(첫 가게만), 인컴, 바리게이트 짓기·철거·한도 연구, 타워·병영, 병력, 10웨이브까지.
 */

/** 웨이브 모드는 20웨이브까지 (10웨이브 중간 보스, 20웨이브 파이널 보스) */
export const PLAY_LAST_WAVE = SIM.waveModeWaves
/** 이 웨이브마다 자동 저장 */
const SAVE_EVERY_WAVES = 5
/** 이보다 적으면 "난이도가 어려울 수 있습니다" (기획서 위치 경고 기준) */
const THIN_STORES = 3
const THIN_BUILDINGS = 30

/** 판을 어떻게 시작하나 */
export interface StartOptions {
  mode: Mode
  /** 게임 밖 연구소 단계 */
  lab?: Partial<Record<LabItem, number>>
  /** 이어하기: 저장해 둔 판 */
  resume?: SaveFile
}

/** 판이 끝났을 때 (결과 화면과 보상에 쓴다) */
export interface PlayResult {
  mode: Mode
  won: boolean
  /** 다 막은 웨이브 수 */
  waves: number
  kills: number
  at: number
}

/** 판 안 연구 메뉴에 보일 이름과 설명 */
const RESEARCH_INFO: Array<{ item: ResearchItem; label: string; detail: (p: GameState['players'][number]) => string }> = [
  { item: 'tier', label: '티어 해금', detail: (p) => `병력·타워 공격력과 병력 체력 2배, 가격 2배 · 지금 ${p.tier}티어` },
  { item: 'barricades', label: '바리게이트 한도 +1', detail: (p) => `지금 ${barricadeLimit(p)}개 → ${barricadeLimit(p) + 1}개` },
  { item: 'barricadeHp', label: '바리게이트 체력 +5%', detail: (p) => `지금 +${pct(p, 'barricadeHp')}% (세운 것도 같이)` },
  { item: 'regen', label: '바리게이트 자동 회복 +5%', detail: (p) => `지금 +${pct(p, 'regen')}%` },
  { item: 'troopDamage', label: '병력 공격력 +5%', detail: (p) => `지금 +${pct(p, 'troopDamage')}%` },
  { item: 'troopRate', label: '병력 공격 속도 +5%', detail: (p) => `지금 +${pct(p, 'troopRate')}%` },
  { item: 'towerDamage', label: '타워 공격력 +5%', detail: (p) => `지금 +${pct(p, 'towerDamage')}%` },
  { item: 'towerRate', label: '타워 공격 속도 +5%', detail: (p) => `지금 +${pct(p, 'towerRate')}%` },
  { item: 'income', label: '인컴 +5%', detail: (p) => `지금 +${pct(p, 'income')}%` },
]
const pct = (p: GameState['players'][number], item: Exclude<ResearchItem, 'tier' | 'barricades'>) => Math.round((researchMult(p, item) - 1) * 100)

export type Speed = 1 | 2 | 4

export const KIND_LABEL: Record<StoreKind, string> = { small: '편의점', mid: '마트', big: '대형마트' }

/** 패널에 보일 값 (몇 번에 한 번만 바꾼다) */
export interface PlaySnapshot {
  money: number
  income: number
  wave: number
  phase: GameState['phase']
  timer: number
  monsters: number
  kills: number
  hasBase: boolean
  baseName: string
  baseHp: number
  baseMax: number
  playerHp: number
  /** 점령 중이면 가게 이름과 진행 (0~1) */
  capturing: { name: string; progress: number } | null
  /** 메뉴로 연 병영의 대기 병력 */
  queue: number
  troops: number
  /** 세운 바리게이트 / 한도 */
  barricades: number
  barricadeLimit: number
  /** 지금 티어의 타워 값 */
  towerCost: number
  workers: number
  mode: Mode
  /** 이번 웨이브에 보스가 있나 (나왔거나 나올 예정) */
  boss: boolean
  /** 가게·건물이 적은 동네 */
  thin: boolean
}

/** 놓으려는 바리게이트: 가운데, 방향(도, 동쪽 0에서 반시계), 길이 (m) */
export interface Placing {
  x: number
  y: number
  angle: number
  len: number
  /** 탭으로 그릴 때 먼저 찍은 시작점 (끝점을 기다리는 중) */
  start: { x: number; y: number } | null
  /** 선이 그려져 있어 놓을 수 있는지 */
  ready: boolean
}

/** 화면에서 만드는 명령 (틱·플레이어는 넣을 때 붙인다) */
export type CommandBody = Command extends infer C ? (C extends Command ? Omit<C, 'tick' | 'player'> : never) : never

/** 메뉴 한 줄 */
export interface MenuOption {
  label: string
  /** 드는 돈 (돈이 모자라면 흐리게) */
  cost?: number
  /** 아래 작은 설명 */
  detail?: string
  cmd: CommandBody
  /** 고를 수 없는 이유 (있으면 흐리게, 누르면 이유를 알린다) */
  disabled?: string
  /** 빨간 버튼 (철거) */
  danger?: boolean
  /** 고른 뒤에도 메뉴를 닫지 않는다 (병력 여러 명 뽑기) */
  keepOpen?: boolean
  /** 명령 대신 '다음에 탭한 곳으로 병력 보내기'를 시작한다 (병영 번호) */
  pickRally?: number
  /** 명령 대신 바리게이트 놓기를 시작한다 (이 자리·방향에서) */
  place?: Placing
  /** 명령 대신 다른 메뉴를 연다 */
  open?: 'research'
}

/** 지도에 미리 보여 줄 자리 */
export type MenuMark =
  | { type: 'barricade'; ends: [number, number, number, number]; remove: boolean }
  | { type: 'building'; building: number; ring: number[] | null }
  | { type: 'store'; store: number }

/** 탭한 것에 할 수 있는 일 (화면 가운데에 뜬다) */
export interface Menu {
  title: string
  sub?: string
  mark: MenuMark
  options: MenuOption[]
  /** 병영 메뉴면 그 건물 (대기 병력을 보여 준다) */
  barracks?: number
  /** 연구 메뉴 (돈이 바뀌면 다시 만든다) */
  research?: boolean
}

interface PlayStore {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error?: string
  world: World | null
  /** 판 (계속 바뀌는 큰 객체라 화면은 getState().game으로 읽는다) */
  game: Game | null
  snap: PlaySnapshot | null
  /** 가게 주인·바리게이트·타워·병영이 바뀔 때마다 1씩 (3D 구조물을 다시 그린다) */
  version: number
  speed: Speed
  toast: { text: string; id: number } | null
  menu: Menu | null
  /**
   * 병력 이동: 고른 부대들이 갈 곳을 고르는 중 (다음 탭한 곳으로). 부대 = 병영 번호, -1은 본진 무료 병력.
   * 병사를 탭하면 그 부대, "병력 이동" 버튼은 내 부대 전부
   */
  rallyFrom: number[] | null
  /** 바리게이트를 놓는 중 (탭하면 자리를 옮긴다) */
  placing: Placing | null
  /**
   * 관전(기본): 지도를 마음대로 돌려 보고, 탭은 가게·내 타워·병영·바리게이트만 연다 (빈 건물·땅은 무시).
   * 편집: 아래 도구(바리게이트·타워·병영)를 골라 짓는다. 시간은 그대로 흐른다
   */
  mode: PlayMode
  /** 편집 모드에서 고른 도구 (타워·병영은 빈 건물을 탭하면 그것만 묻는다) */
  tool: BuildTool | null
  setMode: (mode: PlayMode) => void
  setTool: (tool: BuildTool | null) => void

  /** 판이 끝났으면 결과 */
  result: PlayResult | null
  start: (center: LatLng, opts: StartOptions) => Promise<void>
  restart: () => void
  /** 판을 못 만들었을 때 같은 방법으로 다시 */
  retry: () => void
  quit: () => void
  /** 땅 위 (x, y) 탭: 그곳에 할 수 있는 일을 메뉴로 */
  tapGround: (x: number, y: number) => void
  /** 메뉴에서 고르기 / 닫기 */
  choose: (option: MenuOption) => void
  closeMenu: () => void
  cancelRally: () => void
  /** 내 병력 전부를 고른다 (갈 곳을 탭하면 다 그리로) */
  pickAllTroops: () => void
  /** 고른 부대를 원래 자리(병영 앞·본진 앞)로 */
  rallyHome: () => void
  /** 본진이 없을 때: 캐릭터에서 가장 가까운 가게로 걸어가 본진으로 점령 */
  captureNearest: () => void
  /** 바리게이트 놓기: 돌리기(도), 길이(m) 바꾸기, 놓기, 그만 */
  /** 바리게이트 그리기를 시작한다 (아래 버튼) */
  placeBegin: () => void
  /** 시작점에서 끝점까지 바리게이트 선을 그린다 (끌기·두 번 탭) */
  placeDraw: (ax: number, ay: number, bx: number, by: number) => void
  placeRotate: (deg: number) => void
  placeLength: (dm: number) => void
  placeConfirm: () => void
  placeCancel: () => void
  /** 조이스틱 방향 (로컬 좌표 x 동쪽, y 북쪽. 길이 0이면 선다) */
  steer: (x: number, y: number) => void
  nextSpeed: () => void
  /** 매 프레임: 시간만큼 틱을 돌린다. 틱 사이 보간 비율(0~1)을 돌려준다 */
  frame: (delta: number) => number
}

export type PlayMode = 'watch' | 'edit'
export type BuildTool = 'tower' | 'barracks'

/** 병사가 속한 부대: 병영 번호, 본진 무료 병력은 -1 */
export function troopGroup(home: number): number {
  return home >= 0 ? home : -1
}

/** 내 병력이 있는(또는 뽑을 수 있는) 부대 전부 */
function myGroups(state: GameState): number[] {
  const out: number[] = []
  state.buildings.forEach((b, i) => {
    if (b.kind === 2 && b.owner === 0) out.push(i)
  })
  if (state.troops.some((t) => t.owner === 0 && t.home < 0)) out.push(-1)
  return out
}

/** 병사를 탭했다고 보는 거리 (m) */
const TROOP_TAP_M = 6

/** 그리기용: 틱 직전 위치 (보간). 판 상태에 넣지 않는다 (해시가 바뀌면 안 되니까) */
export const prevXY = new WeakMap<object, { x: number; y: number }>()

/** 탭을 가게·건물·바리게이트·길로 보는 거리 (m) */
const STORE_TAP_M = 30
const BUILDING_TAP_M = 20
const BARRICADE_TAP_M = 5
const ROAD_TAP_M = 20
/** 바리게이트 처음 길이 (m) */
const PLACE_LEN = 12
/** 한 프레임에 돌리는 최대 틱 (폰이 잠깐 멈췄다 돌아와도 몰아서 많이 돌리지 않게) */
const MAX_STEPS_PER_FRAME = 8
const SNAP_EVERY_S = 0.2

let acc = 0
let snapAcc = 0
let pending: Command[] = []
/** 이 판에 넣은 명령 기록 (나중에 랭킹 확인·멀티에 쓴다) */
let log: Command[] = []
let lastSig = ''
/** 무너졌다고 이미 알린 가게 */
const lostShown = new Set<number>()
let seed = 1
let toastId = 0
/** 마지막으로 넣은 조이스틱 방향 (조금 바뀐 건 다시 넣지 않는다) */
let lastSteer = { x: 0, y: 0 }

/** 지금 판을 시작한 곳과 방법 (다시 하기·자동 저장에 쓴다) */
let lastStart: { center: LatLng; opts: StartOptions } | null = null
/** 마지막으로 자동 저장한 웨이브, 마지막으로 본 웨이브 (보스 알림) */
let savedWave = 0
let seenWave = 0

function newGame(world: World, opts: StartOptions): Game {
  seed = (Date.now() % 2147483647) | 0
  acc = 0
  snapAcc = 0
  pending = []
  log = []
  lastSig = ''
  lostShown.clear()
  lastSteer = { x: 0, y: 0 }
  if (opts.resume) {
    const state = opts.resume.state
    savedWave = state.wave
    seenWave = state.wave
    return loadGame(world, state)
  }
  savedWave = 0
  seenWave = 0
  return createGame(world, { seed, mode: opts.mode, lastWave: PLAY_LAST_WAVE, bosses: true, lab: opts.lab })
}

/** 구조물이 바뀌었는지 볼 짧은 표시 */
function structureSig(state: GameState): string {
  let s = ''
  for (const b of state.barricades) s += b.alive ? '1' : '0'
  s += '|'
  for (const st of state.stores) s += `${st.owner}/${st.lost},`
  s += '|'
  state.buildings.forEach((b, i) => {
    if (b.kind !== 0) s += `${i}:${b.kind}:${b.rally ? `${b.rally.x}/${b.rally.y}` : ''},`
  })
  const br = state.players[0]?.baseRally
  if (br) s += `|${br.x}/${br.y}`
  return s
}

function snapshot(game: Game, barracks: number): PlaySnapshot {
  const { state, world } = game
  const p = state.players[0]
  let income = 0
  state.stores.forEach((s, i) => {
    if (s.owner === 0) income += storeIncome(p, world.stores[i].kind)
  })
  const base = p.base >= 0 ? world.stores[p.base] : null
  return {
    money: Math.floor(p.money),
    income: Math.round(income * 10) / 10,
    wave: state.wave,
    phase: state.phase,
    timer: Math.max(0, Math.ceil(state.timer)),
    monsters: state.monsters.length + state.toSpawn,
    kills: state.kills,
    hasBase: p.base >= 0,
    baseName: base?.name ?? '',
    baseHp: p.base >= 0 ? Math.max(0, Math.ceil(state.stores[p.base].hp)) : 0,
    baseMax: base ? SIM.stores[base.kind].hp : 1,
    playerHp: Math.max(0, Math.ceil(p.hp)),
    capturing: p.capturing >= 0 ? { name: world.stores[p.capturing].name, progress: Math.min(1, p.captureTime / SIM.player.captureSeconds) } : null,
    queue: barracks >= 0 ? state.buildings[barracks].queue : 0,
    troops: state.troops.length,
    barricades: barricadesUp(state, 0),
    barricadeLimit: barricadeLimit(p),
    towerCost: towerCost(p),
    workers: workerCount(state, 0),
    mode: state.mode,
    boss: state.bossPending > 0 || state.monsters.some((m) => m.boss > 0),
    thin: world.stores.length < THIN_STORES || world.buildings.length < THIN_BUILDINGS,
  }
}

/** (x, y)에서 가장 가까운 것 번호 (maxDist 안, 없으면 -1) */
function nearestIndex<T extends { x: number; y: number }>(list: T[], x: number, y: number, maxDist: number, ok: (i: number) => boolean = () => true): number {
  let best = -1
  let bestD = maxDist * maxDist
  list.forEach((p, i) => {
    if (!ok(i)) return
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/** 가게 윤곽 (없으면 가게 점 둘레 네모) */
export function storeRing(world: World, s: number): number[] {
  const st = world.stores[s]
  if (st.building) return st.building.ring
  const r = 8
  return [st.x - r, st.y - r, st.x + r, st.y - r, st.x + r, st.y + r, st.x - r, st.y + r]
}

/** 가게 메뉴 */
function storeMenu(game: Game, s: number): Menu {
  const { world, state } = game
  const store = world.stores[s]
  const p = state.players[0]
  const info = SIM.stores[store.kind]
  const mark: MenuMark = { type: 'store', store: s }
  const title = `${KIND_LABEL[store.kind]} · ${store.name}`
  if (state.stores[s].owner === 0) {
    const fix = repairOption(game, STORE_JOB + s, state.stores[s].hp, info.hp)
    if (p.base !== s) return { title, sub: `내 가게 · 인컴 +${info.income}/초 · 체력 ${Math.ceil(state.stores[s].hp)}/${info.hp}`, mark, options: fix }
    const workers = workerCount(state, 0)
    // 본진: 판 안 연구, 작업자
    return {
      title,
      sub: `내 본진 · 인컴 +${info.income}/초 · 체력 ${Math.ceil(state.stores[s].hp)}/${info.hp}`,
      mark,
      options: [
        {
          label: '연구',
          detail: `티어 해금(지금 ${p.tier}티어), 바리게이트 한도·체력, 병력·타워 강화, 인컴`,
          cmd: { kind: 'research', item: 'barricades' },
          open: 'research',
        },
        {
          label: '작업자 뽑기',
          cost: SIM.worker.cost,
          detail: `${workers}/${SIM.worker.limit}명 · 다친 바리게이트·건물을 알아서 찾아가 고쳐요`,
          cmd: { kind: 'worker' },
          disabled: workers >= SIM.worker.limit ? `작업자는 ${SIM.worker.limit}명까지예요` : undefined,
          keepOpen: true,
        },
        ...fix,
      ],
    }
  }
  const lost = state.stores[s].lost === 0
  const cost = captureCost(world, state, 0, s)
  let disabled: string | undefined
  if (p.capturing === s) disabled = '점령하는 중이에요'
  else if (!inCaptureRange(world, p, s)) disabled = `가게 ${SIM.player.captureRange}m 안으로 가야 점령할 수 있어요`
  return {
    title,
    sub: lost
      ? `무너져서 회색이 됐어요 · 되찾으면 인컴 +${info.income}/초`
      : p.base < 0
        ? `점령하면 인컴 +${info.income}/초 · 체력 ${info.hp}`
        : `추가 점령하면 인컴 +${info.income}/초 · 대신 지킬 곳이 늘어요`,
    mark,
    options: [
      {
        label: p.base < 0 ? '본진으로 점령 (무료)' : lost ? '되찾기 (무료)' : '점령',
        cost: cost > 0 ? cost : undefined,
        detail: disabled ?? `${Math.round(captureSeconds(p) * 10) / 10}초 동안 가게 가까이 있으면 내 것`,
        cmd: { kind: 'capture', store: s },
        disabled,
      },
    ],
  }
}

/** 본진 연구 메뉴 */
function researchMenu(game: Game): Menu {
  const { state } = game
  const p = state.players[0]
  return {
    title: '연구',
    sub: '판 안 연구는 상한이 없어요. 올릴 때마다 값이 올라요',
    mark: { type: 'store', store: p.base },
    research: true,
    options: RESEARCH_INFO.map(({ item, label, detail }) => {
      const cost = researchCost(item, researchLevel(p, item))
      const maxed = !Number.isFinite(cost)
      return {
        label: item === 'tier' && !maxed ? `${p.tier + 1}티어 해금` : label,
        cost: maxed ? undefined : cost,
        detail: detail(p),
        cmd: { kind: 'research', item },
        disabled: maxed ? '가장 높은 티어예요' : undefined,
        keepOpen: true,
      }
    }),
  }
}

/** '여기 수리' 메뉴 줄: 다쳤고 작업자가 있을 때만 */
function repairOption(game: Game, target: number, hp: number, max: number): MenuOption[] {
  if (hp >= max) return []
  const n = workerCount(game.state, 0)
  return [
    {
      label: '여기 수리',
      detail: n > 0 ? `작업자 ${n}명이 먼저 이곳을 고쳐요` : '본진에서 작업자를 뽑으면 고칠 수 있어요',
      cmd: { kind: 'repair', target },
      disabled: n > 0 ? undefined : '작업자가 없어요 · 본진을 탭해 뽑아요',
    },
  ]
}

/** 병영 메뉴 (병력 뽑기) */
function barracksMenu(game: Game, b: number, hp: number, mark: MenuMark): Menu {
  return {
    title: '병영',
    sub: `체력 ${Math.ceil(hp)}/${SIM.barracks.hp}`,
    mark,
    barracks: b,
    options: [
      {
        label: `병력 뽑기 · ${game.state.players[0].tier}티어`,
        cost: troopCost(game.state.players[0]),
        detail: `${SIM.troop.buildSeconds}초마다 1명 · 사거리 ${SIM.troop.range}m · 공격력 ${Math.round(troopDamage(game.state.players[0], game.state.players[0].tier))}`,
        cmd: { kind: 'troop', building: b },
        keepOpen: true,
      },
      {
        label: '병력 이동',
        detail: '이 병영 병력이 갈 곳을 탭해요',
        cmd: { kind: 'rally', building: b, x: 0, y: 0 },
        pickRally: b,
      },
      ...repairOption(game, BUILDING_JOB + b, hp, SIM.barracks.hp),
    ],
  }
}

/** 일반 건물 메뉴 (빈 건물이면 타워·병영, 내 병영이면 병력) */
function buildingMenu(game: Game, b: number, ring: number[] | null): Menu {
  const { world, state } = game
  const w = world.buildings[b]
  const st = state.buildings[b]
  const mark: MenuMark = { type: 'building', building: b, ring: ring ?? buildingRing(w.x, w.y) }
  const p = state.players[0]
  if (st.kind === 1)
    return {
      title: `타워 · ${p.tier}티어`,
      sub: `체력 ${Math.ceil(st.hp)}/${SIM.tower.hp} · 사거리 ${SIM.tower.range}m · 공격력 ${Math.round(towerDamage(p))}`,
      mark,
      options: repairOption(game, BUILDING_JOB + b, st.hp, SIM.tower.hp),
    }
  if (st.kind === 3) return { title: '무너진 건물', sub: '타워·병영이 부서진 자리라 다시 지을 수 없어요', mark, options: [] }
  if (st.kind === 2) return barracksMenu(game, b, st.hp, mark)
  // 건물 가까이 가야 지을 수 있다
  const far = inBuildRange(world, state.players[0], b) ? undefined : `건물 ${SIM.player.buildRange}m 안으로 가야 지을 수 있어요`
  return {
    title: '건물',
    sub: far ? '가까이 가면 타워나 병영으로 바꿀 수 있어요' : '타워나 병영으로 바꿀 수 있어요',
    mark,
    options: [
      {
        label: '타워',
        cost: towerCost(p),
        detail: far ?? `사거리 ${SIM.tower.range}m · ${Math.round(towerCooldown(p) * 100) / 100}초마다 ${Math.round(towerDamage(p))}`,
        cmd: { kind: 'tower', building: b },
        disabled: far,
      },
      { label: '병영', cost: SIM.barracks.cost, detail: far ?? `병력(${troopCost(p)})을 뽑아요`, cmd: { kind: 'barracks', building: b }, disabled: far },
      // 멀면: 캐릭터를 그 건물로 걸어가게 (가까워지면 다시 탭)
      ...(far ? [{ label: '이 건물로 걸어가기', detail: '가까이 가면 다시 탭해서 지어요', cmd: { kind: 'move' as const, x: round1(buildingDoor(world, b).x), y: round1(buildingDoor(world, b).y) } }] : []),
    ],
  }
}

export const usePlay = create<PlayStore>((set, get) => {
  const say = (text: string) => set({ toast: { text, id: ++toastId } })
  /** 상태를 바꾸지 않고 지금 넣으면 되는지 본다: 복사본에 적용해 본다 */
  const probe = (cmd: CommandBody): boolean => {
    const game = get().game
    if (!game) return false
    const full = { ...cmd, tick: game.state.tick, player: 0 } as Command
    // 길 지도는 지금 상태 그대로 쓴다 (다시 만들면 느리다)
    const copy: Game = { world: game.world, state: JSON.parse(JSON.stringify(game.state)) as GameState, cache: { ...game.cache } }
    return applyCommand(copy, full)
  }
  /** 다음 틱에 넣을 명령. 지금 상태로 먼저 해 보고 안 되면 이유를 보여 준다 */
  const queue = (cmd: CommandBody, fail?: string): boolean => {
    const game = get().game
    if (!game) return false
    if (!probe(cmd)) {
      if (fail) say(fail)
      return false
    }
    pending.push({ ...cmd, tick: game.state.tick, player: 0 } as Command)
    return true
  }

  return {
    status: 'idle',
    world: null,
    game: null,
    snap: null,
    version: 0,
    speed: 1,
    toast: null,
    menu: null,
    rallyFrom: null,
    placing: null,
    mode: 'watch',
    tool: null,
    result: null,

    setMode(mode) {
      set({ mode, tool: null, menu: null, placing: mode === 'watch' ? null : get().placing })
      if (mode === 'edit') say('편집 모드 · 도구를 고르고 지도를 탭하세요 (시간은 계속 흘러요)')
    },
    setTool(tool) {
      set({ tool, menu: null, placing: null })
      if (tool) say(`${tool === 'tower' ? '타워' : '병영'}로 바꿀 건물을 탭하세요 · 캐릭터 ${SIM.player.buildRange}m 안 건물은 초록 테두리`)
    },

    async start(center, opts) {
      lastStart = { center, opts }
      set({ status: 'loading', error: undefined, world: null, game: null, snap: null, speed: 1, toast: null, menu: null, rallyFrom: null, placing: null, mode: 'watch', tool: null, result: null })
      try {
        const map = await fetchDefenseMap(center, { kakao: false })
        // 3단계 전 서버는 건물 목록(buildings)을 보내지 않는다
        if (!Array.isArray(map.buildings)) throw new Error('서버가 예전 버전이에요. 서버를 업데이트해 주세요 (git pull, pm2 restart udongdi)')
        const world = buildWorld(map)
        if (world.stores.length === 0) throw new Error('이 동네에는 점령할 편의점·마트가 없어요. 다른 곳을 골라 주세요')
        const r = opts.resume
        if (r && (r.stores !== world.stores.length || r.buildings !== world.buildings.length || r.state.stores.length !== world.stores.length))
          throw new Error('그사이 동네 지도가 바뀌어서 이어할 수 없어요. 새로 시작해 주세요')
        // 새로 시작하면 지난 기지는 버린다 (기지 초기화)
        if (!r) await clearSave()
        const game = newGame(world, opts)
        set({ status: 'ready', world, game, snap: snapshot(game, -1), version: get().version + 1 })
        if (r) say(`${r.wave}웨이브까지 막은 기지를 이어해요`)
      } catch (err) {
        set({ status: 'error', error: (err as Error).message })
      }
    },

    retry() {
      if (lastStart) void get().start(lastStart.center, lastStart.opts)
    },

    restart() {
      const world = get().world
      if (!world || !lastStart) return
      // 다시 하기는 같은 동네 새 판 (이어하기였어도 1웨이브부터)
      lastStart = { center: lastStart.center, opts: { mode: lastStart.opts.mode, lab: lastStart.opts.lab } }
      void clearSave()
      const game = newGame(world, lastStart.opts)
      set({ game, snap: snapshot(game, -1), version: get().version + 1, toast: null, menu: null, rallyFrom: null, placing: null, mode: 'watch', tool: null, result: null })
    },

    quit: () => set({ status: 'idle', world: null, game: null, snap: null, toast: null, menu: null, rallyFrom: null, placing: null, result: null }),

    tapGround(x, y) {
      const game = get().game
      if (!game) return
      const { world, state } = game
      if (state.phase === 'won' || state.phase === 'lost' || !state.players[0].alive) return

      // 0. 병력 이동 중이면 탭한 곳으로 보낸다
      const from = get().rallyFrom
      if (from !== null) {
        if (world.nav.solid[cellOf(world.nav, x, y)]) return say('건물 밖 땅을 탭해 주세요')
        set({ rallyFrom: null })
        let sent = 0
        for (const g of from) if (queue({ kind: 'rally', building: g, x: round1(x), y: round1(y) }, '병영이 없어져서 보낼 수 없어요')) sent++
        if (sent > 0) say('병력이 그리로 가요')
        return
      }
      // 0. 내 병사를 탭: 그 부대를 고른다 (다음 탭한 곳으로 간다)
      if (!get().placing) {
        let hit = -1
        let hitD = TROOP_TAP_M * TROOP_TAP_M
        state.troops.forEach((t, i) => {
          if (t.owner !== 0 || t.hp <= 0) return
          const d = (t.x - x) * (t.x - x) + (t.y - y) * (t.y - y)
          if (d < hitD) {
            hitD = d
            hit = i
          }
        })
        if (hit >= 0) {
          const g = troopGroup(state.troops[hit].home)
          const n = state.troops.filter((t) => t.owner === 0 && troopGroup(t.home) === g).length
          set({ menu: null, rallyFrom: [g] })
          return say(`${g < 0 ? '본진 병력' : '이 병영 병력'} ${n}명 · 갈 곳을 탭하세요`)
        }
      }
      // 0. 바리게이트를 그리는 중: 첫 탭은 시작점, 다음 탭은 끝점
      const placing = get().placing
      if (placing) {
        if (!placing.start) return set({ placing: { ...placing, start: { x, y }, ready: false } })
        return get().placeDraw(placing.start.x, placing.start.y, x, y)
      }
      // 1. 가게 건물 안
      const inStore = world.stores.findIndex((s) => s.building && insideRing(s.building.ring, x, y))
      if (inStore >= 0) return set({ menu: storeMenu(game, inStore) })
      // 2. 일반 건물 안 (판의 건물 윤곽, 없으면 지도 타일의 윤곽)
      // 관전 모드는 내가 지은 타워·병영·무너진 자리만 연다. 편집 모드는 고른 도구만 묻는다
      const edit = get().mode === 'edit'
      const tool = get().tool
      const openBuilding = (b: number, ring: number[] | null) => {
        if (!edit && state.buildings[b].kind === 0) return
        const menu = buildingMenu(game, b, ring)
        if (edit && tool && state.buildings[b].kind === 0) menu.options = menu.options.filter((o) => o.cmd.kind === tool)
        set({ menu })
      }
      const own = world.buildings.findIndex((b) => b.ring && insideRing(b.ring, x, y))
      if (own >= 0) return openBuilding(own, world.buildings[own].ring)
      const under = buildingUnder(x, y)
      if (under) {
        const b = nearestIndex(world.buildings, under.x, under.y, 1.5)
        if (b < 0) return edit ? say('이 건물은 쓸 수 없어요 (길에서 너무 멀어요)') : undefined
        return openBuilding(b, under.ring)
      }
      // 3. 내 바리게이트 (선 가까이)
      let bar = -1
      let barD = BARRICADE_TAP_M
      state.barricades.forEach((b, i) => {
        if (!b.alive || b.owner !== 0) return
        const d = segDist(x, y, b.x1, b.y1, b.x2, b.y2)
        if (d < barD) {
          barD = d
          bar = i
        }
      })
      if (bar >= 0) {
        const b = state.barricades[bar]
        const up = upgradeCost(b.level)
        return set({
          menu: {
            title: `바리게이트 · ${b.level}레벨`,
            sub: `체력 ${Math.ceil(b.hp)}/${Math.round(b.maxHp)}`,
            mark: { type: 'barricade', ends: [b.x1, b.y1, b.x2, b.y2], remove: true },
            options: [
              Number.isFinite(up)
                ? { label: `레벨업 → ${b.level + 1}레벨`, cost: up, detail: `최대 체력 ${SIM.barricade.levelHp}배`, cmd: { kind: 'upgrade', barricade: bar } }
                : { label: '최고 레벨', detail: '5레벨이 끝이에요', cmd: { kind: 'upgrade', barricade: bar }, disabled: '5레벨이 끝이에요' },
              ...repairOption(game, bar, b.hp, b.maxHp),
              { label: '철거', detail: `${Math.floor(b.spent * SIM.barricade.refund)} 돌려받아요 (들인 돈의 75%)`, cmd: { kind: 'demolish', barricade: bar }, danger: true },
            ],
          },
        })
      }
      // 4. 건물 윤곽이 없는 가게: 가게 점 근처
      const nearStore = nearestIndex(world.stores, x, y, STORE_TAP_M, (i) => !world.stores[i].building)
      if (nearStore >= 0) return set({ menu: storeMenu(game, nearStore) })
      // 5. 땅: 바리게이트 놓기 (길이면 길을 가로지르게). 관전 모드와 타워·병영 도구일 때는 아무것도 안 한다
      if (!edit || tool) return
      const p = state.players[0]
      const near = nearestPos(world, x, y, ROAD_TAP_M)
      let angle = 0
      if (near) {
        const d = edgeDir(world, near.pos.e, near.pos.o)
        angle = Math.round((Math.atan2(d.dy, d.dx) * 180) / Math.PI + 90)
      }
      const up = barricadesUp(state, 0)
      const limit = barricadeLimit(p)
      const full = up >= limit ? `바리게이트 한도 ${up}/${limit}개 · 본진을 탭해 연구하면 늘어요` : undefined
      const place: Placing = { x, y, angle, len: PLACE_LEN, start: null, ready: true }
      set({
        menu: {
          title: near ? (world.edgeMajor[near.pos.e] ? '큰길' : '길') : '빈 땅',
          sub: `바리게이트 ${up}/${limit}개 · 막으면 몬스터가 돌아가거나 부수고 지나가요`,
          mark: { type: 'barricade', ends: placingEnds(place), remove: false },
          options: [{ label: '바리게이트 놓기', cost: SIM.barricade.cost, detail: full ?? '자리·방향·길이를 맞추고 놓아요', cmd: { kind: 'demolish', barricade: -1 }, disabled: full, place }],
        },
      })
    },

    choose(option) {
      const game = get().game
      if (!game) return
      if (option.disabled) return say(option.disabled)
      if (option.pickRally !== undefined) {
        set({ menu: null, rallyFrom: [option.pickRally] })
        return say('병력이 갈 곳을 탭하세요')
      }
      if (option.place) {
        set({ menu: null, placing: option.place })
        return
      }
      if (option.open === 'research') return set({ menu: researchMenu(game) })
      const short = option.cost !== undefined && game.state.players[0].money < option.cost
      if (!queue(option.cmd, short ? `돈이 모자라요 (${option.label} ${option.cost})` : '지금은 할 수 없어요')) return
      const cmd = option.cmd
      if (cmd.kind === 'demolish') say('바리게이트를 철거했어요')
      else if (cmd.kind === 'upgrade') say('바리게이트 레벨업!')
      else if (cmd.kind === 'research') say('연구 완료')
      else if (cmd.kind === 'repair') say('작업자가 고치러 가요')
      else if (cmd.kind === 'capture') say(`점령 시작: ${SIM.player.captureSeconds}초 동안 가게 가까이 있어요`)
      if (cmd.kind === 'barracks') {
        // 지은 병영은 바로 병력 메뉴로
        const menu = get().menu
        if (menu) set({ menu: barracksMenu(game, cmd.building, SIM.barracks.hp, menu.mark) })
        return
      }
      if (!option.keepOpen) set({ menu: null })
    },

    closeMenu: () => set({ menu: null }),
    cancelRally: () => set({ rallyFrom: null }),
    captureNearest() {
      const game = get().game
      if (!game) return
      const { world, state } = game
      const p = state.players[0]
      let best = -1
      let bestD = Infinity
      world.stores.forEach((st, i) => {
        if (state.stores[i].owner >= 0) return
        const d = (st.x - p.x) * (st.x - p.x) + (st.y - p.y) * (st.y - p.y)
        if (d < bestD) {
          bestD = d
          best = i
        }
      })
      if (best < 0) return say('점령할 가게가 없어요')
      if (queue({ kind: 'capture', store: best }, '지금은 점령할 수 없어요'))
        say(`${world.stores[best].name}(으)로 걸어가 점령해요 · ${SIM.player.captureSeconds}초 동안 가까이 있으면 내 본진`)
    },
    pickAllTroops() {
      const game = get().game
      if (!game) return
      const groups = myGroups(game.state)
      if (groups.length === 0) return say('움직일 병력이 없어요')
      set({ menu: null, placing: null, rallyFrom: groups })
    },
    rallyHome() {
      const from = get().rallyFrom
      if (!from) return
      set({ rallyFrom: null })
      for (const g of from) queue({ kind: 'rallyHome', building: g }, '병영이 없어져서 돌려보낼 수 없어요')
      say('병력이 원래 자리로 돌아가요')
    },

    placeBegin() {
      const game = get().game
      if (!game) return
      const p = game.state.players[0]
      const up = barricadesUp(game.state, 0)
      const limit = barricadeLimit(p)
      if (up >= limit) return say(`바리게이트 한도 ${up}/${limit}개 · 본진을 탭해 연구하면 늘어요`)
      set({ menu: null, rallyFrom: null, mode: 'edit', tool: null, placing: { x: p.x, y: p.y, angle: 0, len: PLACE_LEN, start: null, ready: false } })
    },
    placeDraw(ax, ay, bx, by) {
      const pl = get().placing
      if (!pl) return
      const dx = bx - ax
      const dy = by - ay
      const d = Math.hypot(dx, dy)
      // 너무 짧게 끌면 방향은 그대로 두고 가장 짧은 길이로
      const angle = d > 0.5 ? (Math.atan2(dy, dx) * 180) / Math.PI : pl.angle
      const len = Math.max(SIM.barricade.minLength, Math.min(SIM.barricade.maxLength, d))
      const a = (angle * Math.PI) / 180
      set({ placing: { x: ax + (Math.cos(a) * len) / 2, y: ay + (Math.sin(a) * len) / 2, angle, len, start: null, ready: true } })
    },
    placeRotate(deg) {
      const pl = get().placing
      if (pl?.ready) set({ placing: { ...pl, angle: (((pl.angle + deg) % 360) + 360) % 360 } })
    },
    placeLength(dm) {
      const pl = get().placing
      if (pl?.ready) set({ placing: { ...pl, len: Math.max(SIM.barricade.minLength, Math.min(SIM.barricade.maxLength, pl.len + dm)) } })
    },
    placeConfirm() {
      const { placing: pl, game } = get()
      if (!pl || !game) return
      if (!pl.ready) return say('먼저 지도에서 바리게이트를 그려 주세요')
      const [x1, y1, x2, y2] = placingEnds(pl)
      const p = game.state.players[0]
      const fail =
        p.money < SIM.barricade.cost
          ? `돈이 모자라요 (바리게이트 ${SIM.barricade.cost})`
          : barricadesUp(game.state, 0) >= barricadeLimit(p)
            ? '바리게이트 한도가 찼어요 (본진에서 연구)'
            : '맵 밖으로는 놓을 수 없어요'
      if (queue({ kind: 'barricade', x1, y1, x2, y2 }, fail)) set({ placing: null })
    },
    placeCancel: () => set({ placing: null }),

    steer(x, y) {
      const game = get().game
      if (!game) return
      const l = Math.sqrt(x * x + y * y)
      const sx = l > 0 ? Math.round((x / l) * 100) : 0
      const sy = l > 0 ? Math.round((y / l) * 100) : 0
      // 조금 바뀐 건 넣지 않는다 (방향이 약 5도 넘게 바뀌거나, 서고 갈 때만)
      const stop = sx === 0 && sy === 0
      const wasStop = lastSteer.x === 0 && lastSteer.y === 0
      if (stop === wasStop && (stop || (sx - lastSteer.x) * (sx - lastSteer.x) + (sy - lastSteer.y) * (sy - lastSteer.y) < 81)) return
      lastSteer = { x: sx, y: sy }
      // 같은 틱에 쌓인 조이스틱 명령은 마지막 것만
      pending = pending.filter((c) => c.kind !== 'steer')
      pending.push({ kind: 'steer', x: sx, y: sy, tick: game.state.tick, player: 0 })
    },

    nextSpeed: () => set({ speed: get().speed === 1 ? 2 : get().speed === 2 ? 4 : 1 }),

    frame(delta) {
      const { game, speed, menu } = get()
      if (!game) return 0
      const { state, world } = game
      const running = state.phase !== 'won' && state.phase !== 'lost'
      if (running) {
        acc += Math.min(delta, 0.25) * speed
        let steps = 0
        while (acc >= DT && steps < MAX_STEPS_PER_FRAME) {
          // 보간용으로 틱 직전 위치를 적어 둔다
          for (const m of state.monsters) prevXY.set(m, { x: m.x, y: m.y })
          for (const t of state.troops) prevXY.set(t, { x: t.x, y: t.y })
          for (const w of state.workers) prevXY.set(w, { x: w.x, y: w.y })
          for (const p of state.players) prevXY.set(p, { x: p.x, y: p.y })
          const cmds = pending.map((c) => ({ ...c, tick: state.tick }))
          pending = []
          log.push(...cmds)
          step(game, cmds)
          acc -= DT
          steps++
        }
        if (steps === MAX_STEPS_PER_FRAME) acc = 0
        // 새 웨이브: 보스면 알린다
        if (state.wave !== seenWave) {
          seenWave = state.wave
          if (state.bosses && bossStats(state.wave)) say(state.wave === PLAY_LAST_WAVE ? '파이널 보스가 와요!' : `${state.wave}웨이브 보스가 와요!`)
        }
        // 5웨이브마다 막고 나면 자동 저장
        if (state.phase === 'rest' && state.wave % SAVE_EVERY_WAVES === 0 && state.wave !== savedWave && lastStart) {
          savedWave = state.wave
          const save: SaveFile = {
            v: 1,
            latLng: lastStart.center,
            mode: state.mode,
            lab: lastStart.opts.lab ?? {},
            savedAt: Date.now(),
            wave: state.wave,
            stores: world.stores.length,
            buildings: world.buildings.length,
            state: JSON.parse(JSON.stringify(state)) as GameState,
          }
          void writeSave(save)
          say(`${state.wave}웨이브까지 막았어요 · 자동 저장`)
        }
        // 판이 끝났다
        if ((state.phase === 'won' || state.phase === 'lost') && !get().result) {
          const won = state.phase === 'won'
          void clearSave()
          set({ result: { mode: state.mode, won, waves: won ? state.wave : Math.max(0, state.wave - 1), kills: state.kills, at: Date.now() } })
        }
        const sig = structureSig(state)
        if (sig !== lastSig) {
          lastSig = sig
          // 내 가게가 무너지면 알린다 (본진은 판이 끝나니 빼고)
          state.stores.forEach((st, i) => {
            if (st.lost === 0 && st.owner < 0 && !lostShown.has(i)) {
              lostShown.add(i)
              if (i !== state.players[0].base) say(`${KIND_LABEL[world.stores[i].kind]} ${world.stores[i].name}이(가) 무너졌어요 · 다시 들어가면 공짜로 되찾아요`)
            }
            if (st.owner === 0) lostShown.delete(i)
          })
          set({ version: get().version + 1 })
        }
      }
      snapAcc += delta
      if (snapAcc >= SNAP_EVERY_S) {
        snapAcc = 0
        // 열린 가게 메뉴는 캐릭터가 움직이면 점령 가능 여부가 바뀌니 다시 만든다
        // 빈 건물 메뉴도 캐릭터가 다가가면 지을 수 있게 바뀐다
        const mk = menu?.mark
        const next = menu?.research
          ? researchMenu(game)
          : mk?.type === 'store'
            ? storeMenu(game, mk.store)
            : mk?.type === 'building' && game.state.buildings[mk.building].kind === 0
              ? buildingMenu(game, mk.building, mk.ring)
              : menu
        set({ snap: snapshot(game, menu?.barracks ?? -1), ...(next !== menu ? { menu: next } : {}) })
      }
      return running ? Math.min(1, acc / DT) : 1
    },
  }
})

const round1 = (v: number) => Math.round(v * 10) / 10

/** 놓으려는 바리게이트 선의 양 끝 (0.1m 단위) */
export function placingEnds(pl: Placing): [number, number, number, number] {
  const a = (pl.angle * Math.PI) / 180
  // 끝을 0.1m로 반올림해도 길이 한도(4~30m) 안에 들게 조금 안쪽으로
  const len = Math.max(SIM.barricade.minLength + 0.1, Math.min(SIM.barricade.maxLength - 0.1, pl.len))
  const hx = (Math.cos(a) * len) / 2
  const hy = (Math.sin(a) * len) / 2
  return [round1(pl.x - hx), round1(pl.y - hy), round1(pl.x + hx), round1(pl.y + hy)]
}

function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const l2 = dx * dx + dy * dy
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
  return Math.hypot(ax + dx * t - x, ay + dy * t - y)
}

/** 이 판에 넣은 명령과 시드 (개발용 확인) */
export const playLog = () => ({ seed, commands: log })
