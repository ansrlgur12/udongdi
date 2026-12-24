import { create } from 'zustand'
import type { LatLng } from '@udongdi/shared/types'
import { buildWorld, type World } from '@udongdi/shared/sim'
import { fetchDefenseMap } from '../api/map'
import { heightAt } from '../map/terrain'
import { createShooter, offers as drawOffers, pick as pickCard, stepShooter, type ShooterFx, type ShooterGame } from '../shooter/sim'
import type { Offer } from '../shooter/cards'
import { addBarriers, type BarrierPiece } from '../shooter/barriers'

/**
 * 슈팅 모드 화면 상태. 계산은 shooter/sim, 여기는 입력(조이스틱·시점 끌기)·프레임 진행·카드 고르기·화면용 값.
 * 3D(ShooterLayer)는 매 프레임 frame()을 부르고, 화면(ShooterHud)은 snap을 읽는다.
 */

export interface ShooterSnap {
  hp: number
  maxHp: number
  xp: number
  need: number
  level: number
  seconds: number
  kills: number
  /** 지금 걷는 쪽 비탈 (1m당 높이 차, 오르막 +) */
  slope: number
  boss: { hp: number; maxHp: number } | null
  over: boolean
}

/** 맞은 방향 표시: 언제, 어느 방위에서 (지도 각, 라디안) */
export interface HurtMark {
  at: number
  bearing: number
}

/** 시점: 카메라·조준이 같이 쓴다. 리렌더 없이 바뀌게 일반 객체 */
export const view = {
  yaw: 0,
  /** 위아래 (라디안, + 올려보기) */
  pitch: -0.08,
  /** 마지막으로 시점을 끈 시각 (조준 보조가 카메라를 당기지 않게) */
  lookAt: 0,
}

/** 3D가 읽고 비우는 연출 사건 */
export const shooterFx: ShooterFx[] = []
/** 맞은 방향 (화면이 읽는다) */
export const hurtMarks: HurtMark[] = []

const STEP = 1 / 30
/** 조준 보조가 카메라를 당기는 세기 (rad/s, 각 차이에 곱한다) */
const ASSIST_PULL = 2.2
/** 시점을 끈 뒤 이 시간(ms) 동안은 당기지 않는다 */
const ASSIST_QUIET_MS = 400

interface ShooterStore {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error?: string
  world: World | null
  /** 담·울타리 조각 (그리기·미니맵) */
  barriers: BarrierPiece[]
  game: ShooterGame | null
  snap: ShooterSnap | null
  /** 레벨업 카드 (고를 때까지 멈춘다) */
  offers: Offer[] | null
  paused: boolean
  /** 보스가 나타났다는 알림 (시각) */
  bossAt: number
  start: (center: LatLng) => Promise<void>
  restart: () => void
  quit: () => void
  /** 조이스틱 (화면 기준 x 오른쪽, y 아래, 길이 0~1) */
  move: (jx: number, jy: number) => void
  /** 시점 끌기 (px) */
  look: (dx: number, dy: number) => void
  setPaused: (paused: boolean) => void
  choose: (o: Offer) => void
  /** 매 프레임 (3D에서) */
  frame: (delta: number) => void
}

let acc = 0
let snapAcc = 0
/** 걷는 쪽 비탈을 부드럽게 (한 칸 튀는 값에 표시가 깜빡이지 않게) */
let slopeEma = 0
let lastCenter: LatLng | null = null
let joy = { x: 0, y: 0 }

function snapshot(g: ShooterGame): ShooterSnap {
  const boss = g.mons.find((m) => m.type === 'boss' && m.hp > 0)
  return {
    hp: Math.ceil(g.player.hp),
    maxHp: g.player.maxHp,
    xp: g.xp,
    need: g.need,
    level: g.level,
    seconds: Math.floor(g.t),
    kills: g.kills,
    slope: Math.round(g.player.slope * 100) / 100,
    boss: boss ? { hp: Math.max(0, Math.ceil(boss.hp)), maxHp: boss.maxHp } : null,
    over: g.over,
  }
}

function sameSnap(a: ShooterSnap | null, b: ShooterSnap) {
  if (!a) return false
  return (
    a.hp === b.hp &&
    a.maxHp === b.maxHp &&
    a.xp === b.xp &&
    a.need === b.need &&
    a.level === b.level &&
    a.seconds === b.seconds &&
    a.kills === b.kills &&
    a.slope === b.slope &&
    a.over === b.over &&
    a.boss?.hp === b.boss?.hp &&
    !!a.boss === !!b.boss
  )
}

/** 각을 -π~π로 */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export const useShooter = create<ShooterStore>((set, get) => ({
  status: 'idle',
  world: null,
  barriers: [],
  game: null,
  snap: null,
  offers: null,
  paused: false,
  bossAt: -1,

  async start(center) {
    lastCenter = center
    set({ status: 'loading', error: undefined, world: null, barriers: [], game: null, snap: null, offers: null, paused: false, bossAt: -1 })
    try {
      const map = await fetchDefenseMap(center, { kakao: false })
      if (!Array.isArray(map.buildings)) throw new Error('서버가 예전 버전이에요. 서버를 업데이트해 주세요 (git pull, pm2 restart udongdi)')
      const world = buildWorld(map)
      // 담·울타리는 슈팅 모드 지도에만 세운다
      const barriers = addBarriers(world, map.barriers)
      const game = createShooter(world, heightAt)
      reset(game)
      set({ status: 'ready', world, barriers, game, snap: snapshot(game) })
    } catch (err) {
      set({ status: 'error', error: (err as Error).message })
    }
  },

  restart() {
    const world = get().world
    if (!world) {
      if (lastCenter) void get().start(lastCenter)
      return
    }
    const game = createShooter(world, heightAt)
    reset(game)
    set({ game, snap: snapshot(game), offers: null, paused: false, bossAt: -1 })
  },

  quit() {
    joy = { x: 0, y: 0 }
    shooterFx.length = 0
    hurtMarks.length = 0
    set({ status: 'idle', world: null, barriers: [], game: null, snap: null, offers: null, paused: false })
  },

  move(jx, jy) {
    joy = { x: jx, y: jy }
  },

  look(dx, dy) {
    view.yaw = wrap(view.yaw - dx * 0.006)
    view.pitch = Math.max(-0.45, Math.min(0.35, view.pitch - dy * 0.004))
    view.lookAt = Date.now()
  },

  setPaused: (paused) => set({ paused }),

  choose(o) {
    const g = get().game
    if (!g) return
    pickCard(g, o)
    set({ offers: g.levelUps > 0 ? drawOffers(g) : null, snap: snapshot(g) })
  },

  frame(delta) {
    const { game: g, offers, paused } = get()
    if (!g || g.over || offers || paused) return
    // 조이스틱 (화면 기준) → 지도 방향: 화면 위 = 바라보는 쪽
    const f = { x: -Math.sin(view.yaw), y: Math.cos(view.yaw) }
    const r = { x: Math.cos(view.yaw), y: Math.sin(view.yaw) }
    g.player.moveX = r.x * joy.x - f.x * joy.y
    g.player.moveY = r.y * joy.x - f.y * joy.y
    g.player.yaw = view.yaw

    acc = Math.min(acc + delta, STEP * 6)
    while (acc >= STEP) {
      acc -= STEP
      stepShooter(g, STEP)
      if (g.levelUps > 0 || g.over) break
    }

    // 조준 보조: 시점을 안 끄는 동안 잡은 적 쪽으로 카메라를 살짝 당긴다
    if (g.assist && Date.now() - view.lookAt > ASSIST_QUIET_MS) {
      const want = Math.atan2(-(g.assist.x - g.player.x), g.assist.y - g.player.y)
      const diff = wrap(want - view.yaw)
      view.yaw = wrap(view.yaw + diff * Math.min(1, ASSIST_PULL * delta))
    }

    // 사건 넘기기
    const now = Date.now()
    for (const e of g.fx) {
      if (e.kind === 'hurt') hurtMarks.push({ at: now, bearing: Math.atan2(-(e.fromX - g.player.x), e.fromY - g.player.y) })
      else if (e.kind === 'boss') set({ bossAt: now })
      shooterFx.push(e)
    }
    g.fx.length = 0
    while (hurtMarks.length > 0 && now - hurtMarks[0].at > 900) hurtMarks.shift()
    if (shooterFx.length > 400) shooterFx.splice(0, shooterFx.length - 400)

    if (g.levelUps > 0 && !get().offers) {
      joy = { x: 0, y: 0 }
      set({ offers: drawOffers(g), snap: snapshot(g) })
      return
    }
    // 화면 값은 바뀌었을 때만 넘긴다 (화면을 덜 다시 그리게)
    slopeEma += (g.player.slope - slopeEma) * Math.min(1, delta * 4)
    snapAcc += delta
    if (snapAcc >= 0.1 || g.over) {
      snapAcc = 0
      const next = snapshot(g)
      next.slope = Math.round(slopeEma * 50) / 50
      if (!sameSnap(get().snap, next)) set({ snap: next })
    }
  },
}))

function reset(g: ShooterGame) {
  acc = 0
  snapAcc = 0
  slopeEma = 0
  joy = { x: 0, y: 0 }
  view.yaw = 0
  view.pitch = -0.08
  shooterFx.length = 0
  hurtMarks.length = 0
  g.player.yaw = 0
}
