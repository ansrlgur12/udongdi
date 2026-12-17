import { create } from 'zustand'
import type { DefenseMap, LatLng, StoreSource } from '@udongdi/shared/types'
import { cutEdges, edgeLengths, flowField, placeBarricade, reach, reachBase, type Barricade, type FlowField, type ReachResult } from '@udongdi/shared/defense'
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
  /** 길마다 길이 (m). 지도를 받을 때 한 번 */
  lengths: Float64Array | null
  /** 바리게이트로 끊긴 길 */
  cut: Set<number>
  /** 몬스터가 본진으로 가는 길 지도 (2단계 성능 검증). 바리게이트가 바뀔 때마다 */
  flow: FlowField | null
  storeFilter: StoreFilter
  /** 띄울 몬스터 수 (2단계 성능 검증) */
  monsters: number

  load: (center: LatLng) => Promise<void>
  /** 땅 위 (x, y) 탭: 가까운 바리게이트를 치우거나, 가까운 길에 놓는다 */
  tap: (x: number, y: number) => void
  clear: () => void
  nextStoreFilter: () => void
  nextMonsters: () => void
}

/** 몬스터 수 버튼: 끄기 → 100 → 500 → 1000 */
const MONSTER_STEPS = [0, 100, 500, 1000]

function recompute(map: DefenseMap, barricades: Barricade[], base: Uint8Array, lengths: Float64Array) {
  const cut = cutEdges(map, barricades)
  return { cut, result: reach(map, cut, base), flow: flowField(map, cut, lengths) }
}

export const useDefense = create<DefenseState>((set, get) => ({
  map: null,
  loading: false,
  barricades: [],
  base: null,
  result: null,
  lengths: null,
  cut: new Set(),
  flow: null,
  storeFilter: 'all',
  monsters: 0,

  async load(center) {
    const current = get().map
    if (current && current.origin.lat === center.lat && current.origin.lng === center.lng) return
    set({ loading: true, error: undefined, map: null, barricades: [], base: null, result: null, flow: null, lengths: null })
    try {
      const map = await fetchDefenseMap(center)
      const base = reachBase(map)
      const lengths = edgeLengths(map)
      set({ map, base, lengths, ...recompute(map, [], base, lengths) })
    } catch (err) {
      set({ error: (err as Error).message })
    } finally {
      set({ loading: false })
    }
  },

  tap(x, y) {
    const { map, base, barricades, lengths } = get()
    if (!map || !base || !lengths) return
    const near = barricades.findIndex((b) => Math.hypot(b.x - x, b.y - y) <= REMOVE_RADIUS_M)
    let next: Barricade[]
    if (near >= 0) {
      next = barricades.filter((_, i) => i !== near)
    } else {
      const b = placeBarricade(map, x, y)
      if (!b) return
      next = [...barricades, b]
    }
    set({ barricades: next, ...recompute(map, next, base, lengths) })
  },

  clear() {
    const { map, base, lengths } = get()
    if (!map || !base || !lengths) return
    set({ barricades: [], ...recompute(map, [], base, lengths) })
  },

  nextStoreFilter: () => set({ storeFilter: NEXT_FILTER[get().storeFilter] }),
  nextMonsters: () => {
    const i = MONSTER_STEPS.indexOf(get().monsters)
    set({ monsters: MONSTER_STEPS[(i + 1) % MONSTER_STEPS.length] })
  },
}))
