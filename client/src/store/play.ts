import { create } from 'zustand'
import type { LatLng } from '@udongdi/shared/types'
import {
  applyCommand,
  barricadeEnds,
  buildWorld,
  createGame,
  DT,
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
 * 판 계산은 shared/sim이 하고, 여기는 화면에서 받은 탭을 명령(Command)으로 바꿔 넣고, 틱을 돌리고, 화면에 보일 값을 꺼낸다.
 * 범위: 본진 점령(첫 가게만), 인컴, 바리게이트 짓기·철거, 타워·병영, 병력, 10웨이브까지. 추가 점령·작업자·연구·보스·저장은 없다.
 */

/** 4단계 첫 플레이판은 10웨이브까지, 보스 없이 */
export const PLAY_LAST_WAVE = 10

export type Tool = 'walk' | 'barricade' | 'tower' | 'barracks'
export type Speed = 1 | 2 | 4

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
  /** 고른 병영의 대기 병력 */
  queue: number
  troops: number
}

/** 확인 창에 올린 일 (짓기·철거·점령). 탭하면 바로 하지 않고 여기 올려 "짓기"를 눌러야 한다 */
export interface Plan {
  cmd: CommandBody
  /** 확인 창 글 */
  title: string
  /** 확인 버튼 글 */
  action: string
  /** 지도에 미리 보여 줄 자리 */
  mark:
    | { type: 'barricade'; ends: [number, number, number, number]; remove: boolean }
    | { type: 'tower' | 'barracks'; building: number; ring: number[] | null }
    | { type: 'store'; store: number }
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
  tool: Tool
  /** 고른 병영 (일반 건물 번호, 없으면 -1) */
  selected: number
  speed: Speed
  toast: { text: string; id: number } | null
  /** 확인을 기다리는 일 */
  confirm: Plan | null

  start: (center: LatLng) => Promise<void>
  restart: () => void
  quit: () => void
  setTool: (tool: Tool) => void
  /** 땅 위 (x, y) 탭: 지금 도구에 맞는 명령으로 */
  tapGround: (x: number, y: number) => void
  /** 확인 창 "짓기"/"취소" */
  confirmPlan: () => void
  cancelPlan: () => void
  trainTroop: () => void
  deselect: () => void
  nextSpeed: () => void
  /** 매 프레임: 시간만큼 틱을 돌린다. 틱 사이 보간 비율(0~1)을 돌려준다 */
  frame: (delta: number) => number
}

/** 그리기용: 틱 직전 위치 (보간). 판 상태에 넣지 않는다 (해시가 바뀌면 안 되니까) */
export const prevXY = new WeakMap<object, { x: number; y: number }>()

/** 탭을 가게·건물·바리게이트로 보는 거리 (m) */
const STORE_TAP_M = 40
const BUILDING_TAP_M = 25
const BARRICADE_TAP_M = 15
const ROAD_TAP_M = 40
/** 한 프레임에 돌리는 최대 틱 (폰이 잠깐 멈췄다 돌아와도 몰아서 많이 돌리지 않게) */
const MAX_STEPS_PER_FRAME = 8
const SNAP_EVERY_S = 0.2

/** 화면에서 만드는 명령 (틱·플레이어는 넣을 때 붙인다) */
export type CommandBody = Command extends infer C ? (C extends Command ? Omit<C, 'tick' | 'player'> : never) : never

let acc = 0
let snapAcc = 0
let pending: Command[] = []
/** 이 판에 넣은 명령 기록 (나중에 랭킹 확인·멀티에 쓴다) */
let log: Command[] = []
let lastSig = ''
let seed = 1
let toastId = 0
const xy = { x: 0, y: 0 }

function newGame(world: World): Game {
  seed = (Date.now() % 2147483647) | 0
  acc = 0
  snapAcc = 0
  pending = []
  log = []
  lastSig = ''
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
    if (b.kind !== 0) s += `${i}:${b.kind},`
  })
  return s
}

function snapshot(game: Game, selected: number): PlaySnapshot {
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
    queue: selected >= 0 ? state.buildings[selected].queue : 0,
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

/** 가게 탭: 건물 윤곽 안이면 그 가게, 아니면 가게 점에서 가까운 것 */
function storeAt(world: World, x: number, y: number): number {
  const inside = world.stores.findIndex((s) => s.building && insideRing(s.building.ring, x, y))
  return inside >= 0 ? inside : nearestIndex(world.stores, x, y, STORE_TAP_M)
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
    tool: 'walk',
    selected: -1,
    speed: 1,
    toast: null,
    confirm: null,

    async start(center) {
      set({ status: 'loading', error: undefined, world: null, game: null, snap: null, tool: 'walk', selected: -1, speed: 1, toast: null, confirm: null })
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
      set({ game, snap: snapshot(game, -1), version: get().version + 1, tool: 'walk', selected: -1, toast: null, confirm: null })
    },

    quit: () => set({ status: 'idle', world: null, game: null, snap: null, selected: -1, toast: null, confirm: null }),

    setTool: (tool) => set({ tool, selected: -1, confirm: null }),

    tapGround(x, y) {
      const { game, tool } = get()
      if (!game) return
      const { world, state } = game
      if (state.phase === 'won' || state.phase === 'lost') return
      const p = state.players[0]
      if (!p.alive) return
      /** 확인 창에 올린다 (지금 돈으로 안 되면 이유만 보여 준다) */
      const ask = (plan: Plan, fail: string) => {
        if (!probe(plan.cmd)) {
          set({ confirm: null })
          return say(fail)
        }
        set({ confirm: plan })
      }

      if (tool === 'barricade') {
        const own = nearestIndex(state.barricades, x, y, BARRICADE_TAP_M, (i) => state.barricades[i].alive && state.barricades[i].owner === 0)
        if (own >= 0) {
          const b = state.barricades[own]
          return ask(
            { cmd: { kind: 'demolish', barricade: own }, title: `바리게이트 철거 (+${Math.floor(SIM.barricade.cost * SIM.barricade.refund)})`, action: '철거', mark: { type: 'barricade', ends: barricadeEnds(world, b.at.e, b.at.o), remove: true } },
            '철거할 수 없어요',
          )
        }
        const near = nearestPos(world, x, y, ROAD_TAP_M)
        if (!near) return say('길 위를 탭해 주세요')
        return ask(
          { cmd: { kind: 'barricade', e: near.pos.e, o: near.pos.o }, title: `바리게이트 짓기 (${SIM.barricade.cost})`, action: '짓기', mark: { type: 'barricade', ends: barricadeEnds(world, near.pos.e, near.pos.o), remove: false } },
          `돈이 모자라요 (바리게이트 ${SIM.barricade.cost})`,
        )
      }

      if (tool === 'tower' || tool === 'barracks') {
        const free = (i: number) => state.buildings[i].kind === 0
        // 탭한 곳을 덮는 건물이 있으면 그 건물, 없으면 가까운 건물
        const under = buildingUnder(x, y)
        let b = under ? nearestIndex(world.buildings, under.x, under.y, 1.5) : -1
        if (under && b < 0) return say('이 건물은 쓸 수 없어요 (가게이거나 길에서 너무 멀어요)')
        if (b >= 0 && !free(b)) return say('이미 타워나 병영이에요')
        if (b < 0) b = nearestIndex(world.buildings, x, y, BUILDING_TAP_M, free)
        if (b < 0) return say('가게가 아닌 건물을 탭해 주세요')
        const name = tool === 'tower' ? '타워' : '병영'
        const cost = tool === 'tower' ? SIM.tower.cost : SIM.barracks.cost
        return ask(
          { cmd: { kind: tool, building: b }, title: `${name} 짓기 (${cost})`, action: '짓기', mark: { type: tool, building: b, ring: under?.ring ?? buildingRing(world.buildings[b].x, world.buildings[b].y) } },
          `돈이 모자라요 (${name} ${cost})`,
        )
      }

      // 이동·점령
      const s = storeAt(world, x, y)
      if (s >= 0 && state.stores[s].owner !== 0) {
        if (p.base >= 0) return say('추가 점령은 다음 버전에서 열려요')
        return ask(
          { cmd: { kind: 'capture', store: s }, title: `${world.stores[s].name}을(를) 본진으로 (무료)`, action: '점령', mark: { type: 'store', store: s } },
          '점령할 수 없어요',
        )
      }
      set({ confirm: null })
      const b = nearestIndex(world.buildings, x, y, BUILDING_TAP_M, (i) => state.buildings[i].kind === 2 && state.buildings[i].owner === 0)
      if (b >= 0) {
        set({ selected: b })
        return
      }
      const near = nearestPos(world, x, y, ROAD_TAP_M)
      if (!near) return say('길 위를 탭하면 캐릭터가 그리로 가요')
      queue({ kind: 'move', e: near.pos.e, o: near.pos.o })
    },

    confirmPlan() {
      const plan = get().confirm
      if (!plan) return
      set({ confirm: null })
      const cmd = plan.cmd
      if (cmd.kind === 'demolish') {
        if (queue(cmd, '철거할 수 없어요')) say(`바리게이트 철거 (${Math.floor(SIM.barricade.cost * SIM.barricade.refund)} 돌려받음)`)
      } else if (cmd.kind === 'capture') {
        if (queue(cmd, '점령할 수 없어요')) say(`점령하러 가요 (가서 ${SIM.player.captureSeconds}초)`)
      } else if (cmd.kind === 'barricade') {
        queue(cmd, `돈이 모자라요 (바리게이트 ${SIM.barricade.cost})`)
      } else if (cmd.kind === 'tower' || cmd.kind === 'barracks') {
        const ok = queue(cmd, '돈이 모자라요')
        if (ok && cmd.kind === 'barracks') set({ selected: cmd.building, tool: 'walk' })
      }
    },

    cancelPlan: () => set({ confirm: null }),

    trainTroop() {
      const b = get().selected
      if (b < 0) return
      queue({ kind: 'troop', building: b }, `돈이 모자라요 (병력 ${SIM.troop.cost})`)
    },

    deselect: () => set({ selected: -1 }),

    nextSpeed: () => set({ speed: get().speed === 1 ? 2 : get().speed === 2 ? 4 : 1 }),

    frame(delta) {
      const { game, speed, selected } = get()
      if (!game) return 0
      const { state, world } = game
      const running = state.phase !== 'won' && state.phase !== 'lost'
      if (running) {
        acc += Math.min(delta, 0.25) * speed
        let steps = 0
        while (acc >= DT && steps < MAX_STEPS_PER_FRAME) {
          // 보간용으로 틱 직전 위치를 적어 둔다
          for (const m of state.monsters) prevXY.set(m, at(world, m.pos))
          for (const t of state.troops) prevXY.set(t, at(world, t.pos))
          for (const p of state.players) prevXY.set(p, at(world, p.pos))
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
        set({ snap: snapshot(game, selected) })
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
