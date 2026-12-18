import type { GameState } from './engine'

/**
 * 판 상태 해시 (FNV-1a 32비트, 16진수 8자리). 두 기기·서버가 같은 판을 계산했는지 비교한다.
 * JSON 문자열로 바꿔서 센다 (숫자를 문자로 바꾸는 규칙은 JS 엔진마다 같다)
 */
export function hashState(state: GameState): string {
  const s = JSON.stringify(state)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
