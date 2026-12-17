import { create } from 'zustand'

/** 2단계 성능 검증: 1초마다 잰 값 (개발용) */
export interface PerfSample {
  /** 초당 화면 그리기 횟수 */
  fps: number
  /** 지난 1초 중 가장 길었던 한 프레임 (ms) */
  worstMs: number
  /** 지난 1초 동안 50ms 넘게 걸린 프레임 수 (눈에 띄는 끊김) */
  hitches: number
  /** 몬스터 이동 계산 + 그릴 자리 쓰기에 든 평균 시간 (ms/프레임) */
  swarmMs: number
  /** 맵 위에 나와 있는 몬스터 */
  alive: number
  /** 본진에 닿은 몬스터 (누적) */
  arrivals: number
  /** 지금 그리는 방식 */
  mode: 'model' | 'dot'
}

export const usePerf = create<{ sample: PerfSample | null; set: (s: PerfSample | null) => void }>((set) => ({
  sample: null,
  set: (sample) => set({ sample }),
}))
