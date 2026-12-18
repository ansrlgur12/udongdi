import { useMapTiles } from '../store/mapTiles'

/**
 * 게임판(shared/sim)은 일반 건물을 가운데 점과 높이만 갖는다 (서버 defense.service plainBuildings).
 * 확인 창에서 "그 건물이 맞는지" 보여 주려고, 화면에 이미 받아 둔 지도 타일에서 그 건물 윤곽을 찾는다.
 */

/** 서버는 가운데를 0.1m로 반올림해 보낸다. 이 안이면 같은 건물 */
const SAME_CENTER_M = 1

function center(ring: number[]): { x: number; y: number } {
  let x = 0
  let y = 0
  const n = ring.length / 2
  for (let k = 0; k < ring.length; k += 2) {
    x += ring[k]
    y += ring[k + 1]
  }
  return { x: x / n, y: y / n }
}

export function insideRing(ring: number[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]
    const yi = ring[i + 1]
    const xj = ring[j]
    const yj = ring[j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** 탭한 곳을 덮는 건물 (가운데·높이·윤곽). 없으면 null */
export function buildingUnder(x: number, y: number): { x: number; y: number; height: number; ring: number[] } | null {
  for (const tile of useMapTiles.getState().tiles.values()) {
    for (const [height, ring] of tile.buildings) {
      if (insideRing(ring, x, y)) return { ...center(ring), height, ring }
    }
  }
  return null
}

/** 가운데가 (x, y)인 건물 윤곽. 타일을 아직 못 받았으면 null */
export function buildingRing(x: number, y: number): number[] | null {
  for (const tile of useMapTiles.getState().tiles.values()) {
    for (const [, ring] of tile.buildings) {
      const c = center(ring)
      if (Math.abs(c.x - x) <= SAME_CENTER_M && Math.abs(c.y - y) <= SAME_CENTER_M) return ring
    }
  }
  return null
}
