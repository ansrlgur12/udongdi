import { addWall, cellOf, type World } from '@udongdi/shared/sim'

/**
 * 담·울타리·옹벽(OSM barrier)을 슈팅 모드 지도(World)에 벽으로 세운다.
 * - 캐릭터: 두께 THICK의 얇은 벽 윤곽(inWall)으로 막는다
 * - 몬스터: 2m 칸 지도의 막힌 칸(nav.solid)으로 막는다
 * - 찻길(지도 선)이 지나는 칸은 비워 둔다: 담이 길을 가로지르는 곳은 보통 대문·출입구다
 * 디펜스 모드는 쓰지 않는다 (판 규칙이 바뀌지 않게).
 */

const THICK = 0.5
/** 이 길이(m)마다 길과 겹치는지 본다 */
const SAMPLE_M = 0.5

/** 그리기·미니맵용 조각: 높이와 [x0, y0, x1, y1] */
export interface BarrierPiece {
  h: number
  ax: number
  ay: number
  bx: number
  by: number
}

export function addBarriers(world: World, barriers: Array<[number, number[]]> | undefined): BarrierPiece[] {
  if (!barriers || barriers.length === 0) return []
  const nav = world.nav
  const R = world.map.radiusM
  // 찻길이 지나는 칸
  const road = new Uint8Array(nav.n * nav.n)
  for (const pts of world.edgePts) {
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k]
      const ay = pts[k + 1]
      const dx = pts[k + 2] - ax
      const dy = pts[k + 3] - ay
      const steps = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / (nav.cell / 2)))
      for (let s = 0; s <= steps; s++) road[cellOf(nav, ax + (dx * s) / steps, ay + (dy * s) / steps)] = 1
    }
  }

  const pieces: BarrierPiece[] = []
  const put = (h: number, ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax
    const dy = by - ay
    const len = Math.sqrt(dx * dx + dy * dy)
    if (len < 0.3) return
    const nx = (-dy / len) * (THICK / 2)
    const ny = (dx / len) * (THICK / 2)
    addWall(world, [ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny])
    const steps = Math.ceil(len / SAMPLE_M)
    for (let s = 0; s <= steps; s++) {
      const c = cellOf(nav, ax + (dx * s) / steps, ay + (dy * s) / steps)
      nav.solid[c] = 1
      nav.monsterMask[c] = 1
    }
    pieces.push({ h, ax, ay, bx, by })
  }

  for (const [h, pts] of barriers) {
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k]
      const ay = pts[k + 1]
      const dx = pts[k + 2] - ax
      const dy = pts[k + 3] - ay
      const len = Math.sqrt(dx * dx + dy * dy)
      if (len < 0.1) continue
      const steps = Math.max(1, Math.ceil(len / SAMPLE_M))
      // 길 칸·맵 밖은 끊고, 이어지는 토막만 벽으로
      let from = -1
      for (let s = 0; s <= steps; s++) {
        const x = ax + (dx * s) / steps
        const y = ay + (dy * s) / steps
        const open = x * x + y * y > R * R || road[cellOf(nav, x, y)] === 1
        if (!open && from < 0) from = s
        if ((open || s === steps) && from >= 0) {
          const to = open ? s - 1 : s
          if (to > from) put(h, ax + (dx * from) / steps, ay + (dy * from) / steps, ax + (dx * to) / steps, ay + (dy * to) / steps)
          from = -1
        }
      }
    }
  }
  return pieces
}
