import { create } from 'zustand'
import type { LatLng } from '@udongdi/shared/types'
import { loadRegion } from '../map/region'
import { loadIdentity } from '../lib/identity'
import { currentLatLng } from '../lib/locate'
import { useMapTiles } from './mapTiles'
import { useDefense } from './defense'
import { usePlay } from './play'
import { useShooter } from './shooter'
import { useProfile } from './profile'
import { readSave } from '../lib/saveGame'
import type { LabItem, Mode } from '@udongdi/shared/sim'

/**
 * 화면 상태. 우동디 0단계 뼈대: 메뉴 → 위치 고르기 → 고른 동네의 3D 지도.
 * 화면: loading → menu → game
 * game 안에서: pick(지도 가운데 핀으로 동네 고르기) → map(고른 동네를 맵 중심으로 3D 지도)
 *
 * 판 계산(몬스터·웨이브·인컴)은 3단계에서 shared/sim에 따로 만든다. 여기는 화면 흐름만 둔다.
 */

export type Screen = 'loading' | 'menu' | 'game'
/** verify: 1단계 지도 검증 (개발용, 출시 전에 뺀다) */
export type GameStatus = 'pick' | 'map' | 'verify' | 'play' | 'shoot'

/** 지도에서 고르거나 검색한 위치 */
export interface Spot {
  latLng: LatLng
  name: string
  address?: string
  /** 이름을 서버에서 찾는 중 */
  resolving?: boolean
  /**
   * 가장 가까운 (본토와 길로 이어진) 길까지 거리(m). 확인 중이면 'checking'.
   * 못 쓰는 곳이면 이유: 'none' 300m 안에 길 없음, 'island' 길로 이어지지 않은 섬, 'abroad' 대한민국 밖
   */
  road?: number | 'checking' | 'none' | 'island' | 'abroad'
}

interface GameState {
  screen: Screen
  status: GameStatus
  error?: string
  playerId?: string

  /**
   * 지도 좌표의 기준점(맵 중심). 고르는 중에는 검색하거나 지금 위치로 옮긴 곳,
   * 고른 뒤에는 고른 동네의 중심이다
   */
  center: Spot
  /** 장소 검색 창을 띄웠는지 */
  placeSheet: boolean
  /** 휴대폰 위치를 찾는 중 */
  locating: boolean
  /** 위치를 못 찾은 이유 (권한 없음 등) */
  locateError?: string

  /** 저장된 신원을 읽고 지도를 보여 줄 대한민국 영역을 받는다 */
  init: () => Promise<void>
  setScreen: (screen: Screen) => void
  /** 메뉴에서 "게임 시작": 지금 위치로 지도를 옮기고 가운데 핀으로 동네를 고른다 */
  openPick: () => void
  setPlaceSheet: (open: boolean) => void
  /** 휴대폰 위치로 지도를 옮긴다 */
  locate: () => Promise<void>
  /** 검색한 곳으로 지도를 옮긴다 (가운데 핀이 그곳에서 다시 고른다) */
  moveTo: (spot: Spot) => void
  /** 핀 아래 곳을 맵 중심으로 정하고 3D 지도로 */
  choose: (spot: Spot) => void
  /** 3D 지도에서 "다른 곳 고르기" */
  backToPick: () => void
  /** 1단계 지도 검증 화면을 연다/닫는다 (개발용) */
  openVerify: () => void
  closeVerify: () => void
  /** 4단계: 고른 동네에서 판을 시작한다 / 그만하고 지도로 */
  openPlay: (mode: Mode) => void
  closePlay: () => void
  /** 슈팅 모드: 고른 동네에서 시작 / 그만하고 지도로 */
  openShoot: () => void
  closeShoot: () => void
  /** 메뉴의 "이어하기": 저장한 기지를 불러온다 */
  resume: () => Promise<void>
}

/** 위치를 고르기 전 지도 기준점 (서울시청) */
const DEFAULT_CENTER: Spot = { latLng: { lat: 37.5663, lng: 126.9779 }, name: '서울시청' }

/** 연구소 단계 (서버 프로필에서) */
function labLevels(): Partial<Record<LabItem, number>> {
  return (useProfile.getState().profile?.lab ?? {}) as Partial<Record<LabItem, number>>
}

const sameLatLng = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng

/** 지도 타일 기준점을 옮긴다. 이미 그곳이면 타일을 다시 받지 않는다 */
function moveOrigin(latLng: LatLng) {
  const origin = useMapTiles.getState().origin
  if (!origin || !sameLatLng(origin, latLng)) useMapTiles.getState().reset(latLng)
}

export const useGame = create<GameState>((set, get) => ({
  screen: 'loading',
  status: 'pick',
  center: DEFAULT_CENTER,
  placeSheet: false,
  locating: false,

  async init() {
    const identity = await loadIdentity()
    set({ playerId: identity.playerId })
    moveOrigin(get().center.latLng)
    await loadRegion()
  },

  setScreen: (screen) => set({ screen, error: undefined }),

  openPick() {
    set({ screen: 'game', status: 'pick', placeSheet: false, error: undefined, locateError: undefined })
    void get().locate()
  },

  setPlaceSheet: (placeSheet) => set({ placeSheet }),

  async locate() {
    if (get().locating) return
    set({ locating: true, locateError: undefined })
    try {
      const latLng = await currentLatLng()
      // 그 사이 다른 곳을 골랐으면 그대로 둔다
      if (get().status !== 'pick') return
      get().moveTo({ latLng, name: '지금 위치' })
    } catch (err) {
      set({ locateError: (err as Error).message })
    } finally {
      set({ locating: false })
    }
  },

  moveTo(spot) {
    set({ center: spot, placeSheet: false })
    moveOrigin(spot.latLng)
  },

  choose(spot) {
    set({ center: { ...spot, resolving: false }, status: 'map', placeSheet: false, error: undefined })
    moveOrigin(spot.latLng)
  },

  backToPick: () => set({ status: 'pick', placeSheet: false }),

  openVerify() {
    set({ status: 'verify' })
    void useDefense.getState().load(get().center.latLng)
  },

  closeVerify: () => set({ status: 'map' }),

  openPlay(mode) {
    set({ status: 'play' })
    void usePlay.getState().start(get().center.latLng, { mode, lab: labLevels() })
  },

  closePlay() {
    usePlay.getState().quit()
    set({ status: 'map' })
  },

  openShoot() {
    set({ status: 'shoot' })
    void useShooter.getState().start(get().center.latLng)
  },

  closeShoot() {
    useShooter.getState().quit()
    set({ status: 'map' })
  },

  async resume() {
    const save = await readSave()
    if (!save) return
    const spot: Spot = { latLng: save.latLng, name: '이어하는 기지' }
    set({ screen: 'game', status: 'play', center: spot, placeSheet: false, error: undefined })
    moveOrigin(save.latLng)
    void usePlay.getState().start(save.latLng, { mode: save.mode, lab: save.lab, resume: save })
  },
}))
