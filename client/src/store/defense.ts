import { create } from 'zustand'
import type { DefenseMap, LatLng, StoreSource } from '@udongdi/shared/types'
import { cutEdges, placeBarricade, reach, reachBase, type Barricade, type ReachResult } from '@udongdi/shared/defense'
import { fetchDefenseMap } from '../api/map'

/**
 * 1단계 지도 검증 (개발용 화면). 고른 동네의 막기용 도로 그래프를 받아,
 * 길을 탭해 바리게이트를 놓고 외곽에서 몬스터가 닿는 길을 색칠한다. 가게(카카오·상가정보·OSM)도 같이 보여 준다.
 * 출시 전에 이 화면은 뺀다 (4단계부터 실제 게임 화면이 이 자리를 쓴다)
 */

/** 이미 놓은 바리게이트를 이만큼(m) 안에서 탭하면 치운다 */
const REMOVE_RADIUS_M = 25

/** 보여 줄 가게: 한쪽씩 보며 비교한다 */
export type StoreFilter = StoreSource | 'all' | 'none'
const NEXT_FILTER: Record<StoreFilter, StoreFilter> = { all: 'kakao', kakao: 'sbiz', sbiz: 'osm', osm: 'none', none: 'all' }

interface DefenseState {
  map: DefenseMap | null
  loading: boolean
  error?: string
  barricades: Barricade[]
  /** 바리게이트 없이 외곽에서 닿는 노드 */
  base: Uint8Array | null
  result: ReachResult | null
  storeFilter: StoreFilter

  load: (center: LatLng) => Promise<void>
  /** 땅 위 (x, y) 탭: 가까운 바리게이트를 치우거나, 가까운 길에 놓는다 */
  tap: (x: number, y: number) => void
  clear: () => void
  nextStoreFilter: () => void
}

function recompute(map: DefenseMap, barricades: Barricade[], base: Uint8Array): ReachResult {
  return reach(map, cutEdges(map, barricades), base)
}

export const useDefense = create<DefenseState>((set, get) => ({
  map: null,
  loading: false,
  barricades: [],
  base: null,
  result: null,
  storeFilter: 'all',

  async load(center) {
    const current = get().map
    if (current && current.origin.lat === center.lat && current.origin.lng === center.lng) return
    set({ loading: true, error: undefined, map: null, barricades: [], base: null, result: null })
    try {
      const map = await fetchDefenseMap(center)
      const base = reachBase(map)
      set({ map, base, result: recompute(map, [], base) })
    } catch (err) {
      set({ error: (err as Error).message })
    } finally {
      set({ loading: false })
    }
  },

  tap(x, y) {
    const { map, base, barricades } = get()
    if (!map || !base) return
    const near = barricades.findIndex((b) => Math.hypot(b.x - x, b.y - y) <= REMOVE_RADIUS_M)
    let next: Barricade[]
    if (near >= 0) {
      next = barricades.filter((_, i) => i !== near)
    } else {
      const b = placeBarricade(map, x, y)
      if (!b) return
      next = [...barricades, b]
    }
    set({ barricades: next, result: recompute(map, next, base) })
  },

  clear() {
    const { map, base } = get()
    if (!map || !base) return
    set({ barricades: [], result: recompute(map, [], base) })
  },

  nextStoreFilter: () => set({ storeFilter: NEXT_FILTER[get().storeFilter] }),
}))
