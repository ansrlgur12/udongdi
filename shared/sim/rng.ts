/**
 * 시드를 받는 난수 (mulberry32). 판 계산에서는 Math.random 대신 이것만 쓴다.
 * 상태가 숫자 하나라 저장·해시가 쉽다.
 */
export function nextRandom(state: { rng: number }): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) | 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** 0 이상 n 미만 정수 */
export const randomInt = (state: { rng: number }, n: number) => Math.floor(nextRandom(state) * n)
