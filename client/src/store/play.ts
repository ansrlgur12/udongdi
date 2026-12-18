import { create } from 'zustand'
import type { LatLng, StoreKind } from '@udongdi/shared/types'
import {
  applyCommand,
  barricadeEnds,
  buildWorld,
  createGame,
  DT,
  inBuildRange,
  inCaptureRange,
  monsterPoint,
  nearestPos,
  posXY,
  SIM,
  step,
  type Command,
  type Game,
  type GameState,
  type World,
} from '@udongdi/shared/sim'
import { fetchDefenseMap } from '../api/map'
import { buildingRing, buildingUnder, insideRing } from '../map/buildingOutline'

/**
 * 4단계 첫 플레이판: 고른 동네에서 한 판을 돌린다.
 * 판 계산은 shared/sim이 하고, 여기는 화면 입력(조이스틱, 탭)을 명령(Command)으로 바꿔 넣고, 틱을 돌리고, 화면에 보일 값을 꺼낸다.
 *  - 조이스틱: 캐릭터가 길을 따라 그 방향으로 간다 (steer 명령)
 *  - 탭: 탭한 것(가게·건물·바리게이트·길)에 할 수 있는 일을 화면 가운데 메뉴로 띄운다. 고르면 그때 명령을 넣는다
 * 범위: 본진 점령(첫 가게만), 인컴, 바리게이트 짓기·철거, 타워·병영, 병력, 10웨이브까지. 추가 점령·작업자·연구·보스·저장은 없다.
 */

/** 4단계 첫 플레이판은 10웨이브까지, 보스 없이 */
export const PLAY_LAST_WAVE = 10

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
  /** 명령 대신 '다음에 탭한 길로 병력 보내기'를 시작한다 (병영 번호) */
  pickRally?: number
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
  /** 병력 이동: 이 병영의 병력이 갈 길을 고르는 중 (다음 탭이 길이면 그리로) */
  rallyFrom: number | null

  start: (center: LatLng) => Promise<void>
  restart: () => void
  quit: () => void
  /** 땅 위 (x, y) 탭: 그곳에 할 수 있는 일을 메뉴로 */
  tapGround: (x: number, y: number) => void
  /** 메뉴에서 고르기 / 닫기 */
  choose: (option: MenuOption) => void
  closeMenu: () => void
  cancelRally: () => void
  /** 조이스틱 방향 (로컬 좌표 x 동쪽, y 북쪽. 길이 0이면 선다) */
  steer: (x: number, y: number) => void
  nextSpeed: () => void
  /** 매 프레임: 시간만큼 틱을 돌린다. 틱 사이 보간 비율(0~1)을 돌려준다 */
  frame: (delta: number) => number
}

/** 그리기용: 틱 직전 위치 (보간). 판 상태에 넣지 않는다 (해시가 바뀌면 안 되니까) */
export const prevXY = new WeakMap<object, { x: number; y: number }>()

/** 탭을 가게·건물·바리게이트·길로 보는 거리 (m) */
const STORE_TAP_M = 30
const BUILDING_TAP_M = 20
const BARRICADE_TAP_M = 15
const ROAD_TAP_M = 30
/** 한 프레임에 돌리는 최대 틱 (폰이 잠깐 멈췄다 돌아와도 몰아서 많이 돌리지 않게) */
const MAX_STEPS_PER_FRAME = 8
const SNAP_EVERY_S = 0.2

let acc = 0
let snapAcc = 0
let pending: Command[] = []
/** 이 판에 넣은 명령 기록 (나중에 랭킹 확인·멀티에 쓴다) */
let log: Command[] = []
let lastSig = ''
let seed = 1
let toastId = 0
/** 마지막으로 넣은 조이스틱 방향 (조금 바뀐 건 다시 넣지 않는다) */
let lastSteer = { x: 0, y: 0 }
const xy = { x: 0, y: 0 }

function newGame(world: World): Game {
  seed = (Date.now() % 2147483647) | 0
  acc = 0
  snapAcc = 0
  pending = []
  log = []
  lastSig = ''
  lastSteer = { x: 0, y: 0 }
  return createGame(world, { seed, mode: 'wave', lastWave: PLAY_LAST_WAVE, bosses: false })
}

/** 구조물이 바뀌었는지 볼 짧은 표시 */
function structureSig(state: GameState): string {
  let s = ''
  for (const b of state.barricades) s += b.alive ? '1' : '0'
  s += '|'
  for (const st of state.stores) s += st.owner + ','
  s += '|'
  state.buildings.forEach((b, i) => {
    if (b.kind !== 0) s += `${i}:${b.kind}:${b.rally ? `${b.rally.e}/${b.rally.o}` : ''},`
  })
  return s
}

function snapshot(game: Game, barracks: number): PlaySnapshot {
  const { state, world } = game
  const p = state.players[0]
  let income = 0
  state.stores.forEach((s, i) => {
    if (s.owner === 0) income += SIM.stores[world.stores[i].kind].income
  })
  const base = p.base >= 0 ? world.stores[p.base] : null
  return {
    money: Math.floor(p.money),
    income,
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
  if (state.stores[s].owner === 0) return { title, sub: `내 ${p.base === s ? '본진' : '가게'} · 인컴 +${info.income}/초`, mark, options: [] }
  let disabled: string | undefined
  if (p.base >= 0) disabled = '추가 점령은 다음 버전에서 열려요'
  else if (p.capturing === s) disabled = '점령하는 중이에요'
  else if (!inCaptureRange(world, p, s)) disabled = `가게 ${SIM.player.captureRange}m 안으로 가야 점령할 수 있어요`
  return {
    title,
    sub: `점령하면 인컴 +${info.income}/초 · 체력 ${info.hp}`,
    mark,
    options: [
      {
        label: p.base < 0 ? '본진으로 점령 (무료)' : '점령',
        detail: disabled ?? `${SIM.player.captureSeconds}초 동안 가게 가까이 있으면 내 것`,
        cmd: { kind: 'capture', store: s },
        disabled,
      },
    ],
  }
}

/** 병영 메뉴 (병력 뽑기) */
function barracksMenu(b: number, hp: number, mark: MenuMark): Menu {
  return {
    title: '병영',
    sub: `체력 ${Math.ceil(hp)}/${SIM.barracks.hp}`,
    mark,
    barracks: b,
    options: [
      {
        label: '병력 뽑기',
        cost: SIM.troop.cost,
        detail: `${SIM.troop.buildSeconds}초마다 1명 · 사거리 ${SIM.troop.range}m`,
        cmd: { kind: 'troop', building: b },
        keepOpen: true,
      },
      {
        label: '병력 이동',
        detail: '이 병영 병력이 갈 길을 탭해요',
        cmd: { kind: 'rally', building: b, e: 0, o: 0 },
        pickRally: b,
      },
    ],
  }
}

/** 일반 건물 메뉴 (빈 건물이면 타워·병영, 내 병영이면 병력) */
function buildingMenu(game: Game, b: number, ring: number[] | null): Menu {
  const { world, state } = game
  const w = world.buildings[b]
  const st = state.buildings[b]
  const mark: MenuMark = { type: 'building', building: b, ring: ring ?? buildingRing(w.x, w.y) }
  if (st.kind === 1) return { title: '타워', sub: `체력 ${Math.ceil(st.hp)}/${SIM.tower.hp} · 사거리 ${SIM.tower.range}m`, mark, options: [] }
  if (st.kind === 2) return barracksMenu(b, st.hp, mark)
  // 건물 가까이 가야 지을 수 있다
  const far = inBuildRange(world, state.players[0], b) ? undefined : `건물 ${SIM.player.buildRange}m 안으로 가야 지을 수 있어요`
  return {
    title: '건물',
    sub: far ? '가까이 가면 타워나 병영으로 바꿀 수 있어요' : '타워나 병영으로 바꿀 수 있어요',
    mark,
    options: [
      { label: '타워', cost: SIM.tower.cost, detail: far ?? `사거리 ${SIM.tower.range}m · ${SIM.tower.cooldown}초마다 ${SIM.tower.damage}`, cmd: { kind: 'tower', building: b }, disabled: far },
      { label: '병영', cost: SIM.barracks.cost, detail: far ?? `병력(${SIM.troop.cost})을 뽑아요`, cmd: { kind: 'barracks', building: b }, disabled: far },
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
    const copy: Game = { world: game.world, state: JSON.parse(JSON.stringify(game.state)) as GameState, cache: { ...game.cache, dirty: true } }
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

    async start(center) {
      set({ status: 'loading', error: undefined, world: null, game: null, snap: null, speed: 1, toast: null, menu: null, rallyFrom: null })
      try {
        const map = await fetchDefenseMap(center, { kakao: false })
        // 3단계 전 서버는 건물 목록(buildings)을 보내지 않는다
        if (!Array.isArray(map.buildings)) throw new Error('서버가 예전 버전이에요. 서버를 업데이트해 주세요 (git pull, pm2 restart udongdi)')
        const world = buildWorld(map)
        if (world.stores.length === 0) throw new Error('이 동네에는 점령할 편의점·마트가 없어요. 다른 곳을 골라 주세요')
        const game = newGame(world)
        set({ status: 'ready', world, game, snap: snapshot(game, -1), version: get().version + 1 })
      } catch (err) {
        set({ status: 'error', error: (err as Error).message })
      }
    },

    restart() {
      const world = get().world
      if (!world) return
      const game = newGame(world)
      set({ game, snap: snapshot(game, -1), version: get().version + 1, toast: null, menu: null, rallyFrom: null })
    },

    quit: () => set({ status: 'idle', world: null, game: null, snap: null, toast: null, menu: null, rallyFrom: null }),

    tapGround(x, y) {
      const game = get().game
      if (!game) return
      const { world, state } = game
      if (state.phase === 'won' || state.phase === 'lost' || !state.players[0].alive) return

      // 0. 병력 이동 중이면 탭한 길로 보낸다
      const from = get().rallyFrom
      if (from !== null) {
        const road = nearestPos(world, x, y, ROAD_TAP_M, (e) => world.mainEdge[e] === 1)
        if (!road) return say('병력이 갈 길을 탭해 주세요')
        set({ rallyFrom: null })
        if (queue({ kind: 'rally', building: from, e: road.pos.e, o: road.pos.o }, '병영이 없어져서 보낼 수 없어요')) say('병력이 그 길로 가요')
        return
      }
      // 1. 가게 건물 안
      const inStore = world.stores.findIndex((s) => s.building && insideRing(s.building.ring, x, y))
      if (inStore >= 0) return set({ menu: storeMenu(game, inStore) })
      // 2. 일반 건물 안 (지도 타일의 실제 윤곽)
      const under = buildingUnder(x, y)
      if (under) {
        const b = nearestIndex(world.buildings, under.x, under.y, 1.5)
        if (b < 0) return say('이 건물은 쓸 수 없어요 (길에서 너무 멀어요)')
        return set({ menu: buildingMenu(game, b, under.ring) })
      }
      // 3. 내 바리게이트
      const own = nearestIndex(state.barricades, x, y, BARRICADE_TAP_M, (i) => state.barricades[i].alive && state.barricades[i].owner === 0)
      if (own >= 0) {
        const b = state.barricades[own]
        return set({
          menu: {
            title: '바리게이트',
            sub: `체력 ${Math.ceil(b.hp)}/${b.maxHp}`,
            mark: { type: 'barricade', ends: barricadeEnds(world, b.at.e, b.at.o), remove: true },
            options: [{ label: '철거', detail: `${Math.floor(SIM.barricade.cost * SIM.barricade.refund)} 돌려받아요`, cmd: { kind: 'demolish', barricade: own }, danger: true }],
          },
        })
      }
      // 4. 건물 윤곽이 없는 가게: 가게 점 근처
      const nearStore = nearestIndex(world.stores, x, y, STORE_TAP_M, (i) => !world.stores[i].building)
      if (nearStore >= 0) return set({ menu: storeMenu(game, nearStore) })
      // 5. 지도 타일을 아직 못 받은 건물: 길에서 떨어진 곳이면 가운데 점 근처
      const nearBuilding = nearestIndex(world.buildings, x, y, BUILDING_TAP_M)
      if (nearBuilding >= 0 && !nearestPos(world, x, y, 6)) return set({ menu: buildingMenu(game, nearBuilding, null) })
      // 6. 길
      const near = nearestPos(world, x, y, ROAD_TAP_M)
      if (!near) return set({ menu: null })
      set({
        menu: {
          title: world.edgeMajor[near.pos.e] ? '큰길' : '길',
          sub: '막으면 몬스터가 돌아가거나 부수고 지나가요',
          mark: { type: 'barricade', ends: barricadeEnds(world, near.pos.e, near.pos.o), remove: false },
          options: [{ label: '바리게이트', cost: SIM.barricade.cost, detail: `체력 ${SIM.barricade.hp}`, cmd: { kind: 'barricade', e: near.pos.e, o: near.pos.o } }],
        },
      })
    },

    choose(option) {
      const game = get().game
      if (!game) return
      if (option.disabled) return say(option.disabled)
      if (option.pickRally !== undefined) {
        set({ menu: null, rallyFrom: option.pickRally })
        return say('병력이 갈 길을 탭하세요')
      }
      const short = option.cost !== undefined && game.state.players[0].money < option.cost
      if (!queue(option.cmd, short ? `돈이 모자라요 (${option.label} ${option.cost})` : '지금은 할 수 없어요')) return
      const cmd = option.cmd
      if (cmd.kind === 'demolish') say(`바리게이트 철거 (${Math.floor(SIM.barricade.cost * SIM.barricade.refund)} 돌려받음)`)
      else if (cmd.kind === 'capture') say(`점령 시작: ${SIM.player.captureSeconds}초 동안 가게 가까이 있어요`)
      if (cmd.kind === 'barracks') {
        // 지은 병영은 바로 병력 메뉴로
        const menu = get().menu
        if (menu) set({ menu: barracksMenu(cmd.building, SIM.barracks.hp, menu.mark) })
        return
      }
      if (!option.keepOpen) set({ menu: null })
    },

    closeMenu: () => set({ menu: null }),
    cancelRally: () => set({ rallyFrom: null }),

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
          for (const m of state.monsters) {
            monsterPoint(world, m, xy)
            prevXY.set(m, { x: xy.x, y: xy.y })
          }
          for (const t of state.troops) prevXY.set(t, at(world, t.pos))
          for (const p of state.players) prevXY.set(p, { x: p.x, y: p.y })
          const cmds = pending.map((c) => ({ ...c, tick: state.tick }))
          pending = []
          log.push(...cmds)
          step(game, cmds)
          acc -= DT
          steps++
        }
        if (steps === MAX_STEPS_PER_FRAME) acc = 0
        const sig = structureSig(state)
        if (sig !== lastSig) {
          lastSig = sig
          set({ version: get().version + 1 })
        }
      }
      snapAcc += delta
      if (snapAcc >= SNAP_EVERY_S) {
        snapAcc = 0
        // 열린 가게 메뉴는 캐릭터가 움직이면 점령 가능 여부가 바뀌니 다시 만든다
        // 빈 건물 메뉴도 캐릭터가 다가가면 지을 수 있게 바뀐다
        const mk = menu?.mark
        const next =
          mk?.type === 'store'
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

function at(world: World, pos: { e: number; o: number }) {
  posXY(world, pos.e, pos.o, xy)
  return { x: xy.x, y: xy.y }
}

/** 이 판에 넣은 명령과 시드 (개발용 확인) */
export const playLog = () => ({ seed, commands: log })
