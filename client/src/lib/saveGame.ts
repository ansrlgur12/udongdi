import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import type { LatLng } from '@udongdi/shared/types'
import type { GameState, LabItem, Mode } from '@udongdi/shared/sim'

/**
 * 5웨이브마다 자동 저장하는 기지 하나 (폰 안에만). 이어하기로 그 웨이브 정비 시간부터 다시 한다.
 * 기지는 하나뿐이라, 새 동네에서 시작하면 지난 기지는 버린다 (기지 초기화).
 * 동네 이름은 저장하지 않는다 (지도 서비스 이름은 쌓아 두지 않는다). 위경도만 두고 다시 불러온다
 */
export interface SaveFile {
  v: 1
  latLng: LatLng
  mode: Mode
  lab: Partial<Record<LabItem, number>>
  savedAt: number
  wave: number
  /** 동네 지도가 그사이 바뀌었는지 볼 표시 (가게·건물 수) */
  stores: number
  buildings: number
  state: GameState
}

/** 메뉴에 보일 저장 요약 */
export interface SaveMeta {
  mode: Mode
  wave: number
  savedAt: number
}

const KEY = 'udongdi.save.v1'

interface SaveStore {
  meta: SaveMeta | null
  refresh: () => Promise<void>
}

export const useSave = create<SaveStore>((set) => ({
  meta: null,
  async refresh() {
    const s = await readSave()
    set({ meta: s ? { mode: s.mode, wave: s.wave, savedAt: s.savedAt } : null })
  },
}))

export async function readSave(): Promise<SaveFile | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as SaveFile
    return s && s.v === 1 && s.state ? s : null
  } catch {
    return null
  }
}

export async function writeSave(save: SaveFile): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(save))
    useSave.setState({ meta: { mode: save.mode, wave: save.wave, savedAt: save.savedAt } })
  } catch {
    // 저장 못 해도 판은 계속한다
  }
}

/** 기지 초기화 (판이 끝났을 때도) */
export async function clearSave(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => undefined)
  useSave.setState({ meta: null })
}
