import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color, MeshLambertMaterial, ShapeUtils, Vector2 } from 'three'
import type { LatLng } from '@udongdi/shared/types'
import { project } from '@udongdi/shared/geo'
import { useMapTiles } from '../store/mapTiles'
import { nightMaterials } from './daylight'
import { addFacade } from './surfaceShaders'
import { terrainHeightAt } from './terrain'
import { LANDMARKS, type TowerStyle } from './landmarks'

const PALETTE = ['#fbf3e8', '#f5e8d6', '#e8f0f5', '#f9ebe7', '#ebf5e6', '#f6f0df']
const WALL_SHADE = 0.92
/** 비탈에 선 건물도 땅에 떠 보이지 않게 벽을 땅속까지 내린다 */
const SINK_M = 3

/** 이보다 높으면 유리 외벽 고층 건물로 그린다 */
const TOWER_MIN_M = 50
/** 고층 건물 기본 유리색들 [유리, 띠] */
const TOWER_PALETTE: Array<[string, string]> = [
  ['#86b4dd', '#5f8bb2'],
  ['#8ccac8', '#62a09f'],
  ['#b6c7d8', '#8a9db1'],
  ['#8fa6c0', '#667d98'],
  ['#c3d8e8', '#93acc0'],
]
/** 유리는 위로 갈수록 하늘을 비춰 밝아진다 */
const GLASS_SKY = new Color('#e3eff8')
/** 한 층 띠 높이 (최대 띠 수를 넘으면 더 두껍게) */
const TOWER_FLOOR_M = 4
const TOWER_MAX_BANDS = 60
/** 이보다 높은 건물은 꼭대기에 안테나와 빨간 항공등 */
const ANTENNA_MIN_M = 150
const BEACON_MIN_M = 100

/**
 * 건물 종류 (서버 building-kinds, scripts/build-barriers.ts와 같은 번호). 모르면(0) 높이·바닥 모양으로 짐작한다
 */
export const KIND = { unknown: 0, apartment: 1, shop: 2, office: 3, house: 4, public: 5, industrial: 6, religious: 7 } as const

/** 종류별 벽·지붕 색 */
const LOOKS: Record<number, { walls: string[]; roofs: string[] }> = {
  [KIND.unknown]: { walls: PALETTE, roofs: PALETTE },
  [KIND.apartment]: { walls: ['#f4f1ea', '#efe9dc', '#eceff1', '#f3ece4', '#ece6da'], roofs: ['#8fa3a6', '#9aa0a6', '#a39c90'] },
  [KIND.shop]: { walls: ['#d9d4cc', '#c9c2b8', '#bfb3a3', '#d7cfc4', '#b9b6b0', '#cdbfae', '#a9a39a'], roofs: ['#a3a3a3', '#9a958c'] },
  [KIND.office]: { walls: ['#7d93aa', '#8aa0b0', '#6f8799'], roofs: ['#b8c2cc'] },
  [KIND.house]: { walls: ['#a8664b', '#b5785c', '#9c5a43', '#c49a7a', '#e8e2d6', '#d9cfc0'], roofs: ['#b5463a', '#3f6fa3', '#4a7d57', '#8b5a3c', '#6b6f75'] },
  [KIND.public]: { walls: ['#efe6cf', '#e6dcc2', '#f1ece0'], roofs: ['#b9b1a1', '#a7a091'] },
  [KIND.industrial]: { walls: ['#aab4bd', '#9fa9b0', '#c3c7c9', '#8fa1ad'], roofs: ['#cfd6dc', '#b9c3c9'] },
  [KIND.religious]: { walls: ['#f3efe8', '#e9e2d6'], roofs: ['#9c4a3f', '#6b6f75'] },
}

/**
 * 밤에 켜지는 창문 자리 (종류별, 벽 무늬 셰이더와 같은 값): 층 높이, 칸 너비, 창 아래·위 높이, 창 너비, 몇 층부터.
 * null이면 창문 불빛 없음 (공장)
 */
interface WindowSpec {
  floor: number
  gap: number
  y0: number
  y1: number
  width: (cw: number) => number
  firstFloor: (height: number) => number
}
const WINDOWS: Record<number, WindowSpec | null> = {
  [KIND.unknown]: { floor: 3, gap: 5, y0: 0.95, y1: 2.45, width: () => 1.4, firstFloor: () => 0 },
  [KIND.apartment]: { floor: 2.8, gap: 3.6, y0: 1.05, y1: 2.55, width: (cw) => cw - 0.5, firstFloor: () => 1 },
  [KIND.shop]: { floor: 3.3, gap: 4.5, y0: 1.1, y1: 2.9, width: (cw) => cw - 0.4, firstFloor: () => 1 },
  [KIND.office]: { floor: 3.8, gap: 3, y0: 0.6, y1: 3.2, width: (cw) => cw - 0.1, firstFloor: () => 1 },
  [KIND.house]: { floor: 2.8, gap: 3.2, y0: 1.0, y1: 2.2, width: () => 1.2, firstFloor: (h) => (h > 8.5 ? 1 : 0) },
  [KIND.public]: { floor: 3.6, gap: 4, y0: 1.0, y1: 2.6, width: (cw) => cw - 0.8, firstFloor: () => 0 },
  [KIND.industrial]: null,
  [KIND.religious]: { floor: 3, gap: 5, y0: 0.95, y1: 2.45, width: () => 1.4, firstFloor: () => 0 },
}

function polygonArea(pts: Vector2[]) {
  let a = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y)
  return Math.abs(a) / 2
}

/** 긴 쪽 / 짧은 쪽 (주축 방향으로 잰 길이 비) */
function aspectOf(pts: Vector2[]) {
  const c = centroid(pts)
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of pts) {
    sxx += (p.x - c.x) ** 2
    syy += (p.y - c.y) ** 2
    sxy += (p.x - c.x) * (p.y - c.y)
  }
  const t = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const ux = Math.cos(t)
  const uy = Math.sin(t)
  let a0 = Infinity
  let a1 = -Infinity
  let b0 = Infinity
  let b1 = -Infinity
  for (const p of pts) {
    const a = (p.x - c.x) * ux + (p.y - c.y) * uy
    const b = -(p.x - c.x) * uy + (p.y - c.y) * ux
    a0 = Math.min(a0, a)
    a1 = Math.max(a1, a)
    b0 = Math.min(b0, b)
    b1 = Math.max(b1, b)
  }
  const l = Math.max(a1 - a0, b1 - b0)
  const w = Math.min(a1 - a0, b1 - b0)
  return l / Math.max(1, w)
}

/**
 * OSM에 종류가 없는 건물(building=yes): 높이·바닥 넓이·길쭉한 정도로 짐작한다.
 * 한국 동네: 길쭉하고 높으면 판상형 아파트, 작고 높으면 탑상형 아파트, 넓고 높으면 오피스,
 * 4~5층 작은 건물은 빌라, 큰길가 3~8층은 상가, 낮고 넓으면 공장·창고, 낮고 작으면 주택
 */
function guessKind(h: number, pts: Vector2[]): number {
  const area = polygonArea(pts)
  const aspect = aspectOf(pts)
  if (h >= 50) return area < 1100 || aspect >= 1.8 ? KIND.apartment : KIND.office
  if (h >= 24) return aspect >= 2.2 ? KIND.apartment : area > 1500 ? KIND.office : KIND.shop
  if (h > 9) {
    if (aspect >= 3 && h >= 15) return KIND.apartment
    if (area < 450) return KIND.house
    return area > 4000 && h <= 15 ? KIND.industrial : KIND.shop
  }
  if (area < 220) return KIND.house
  if (area > 2500) return KIND.industrial
  return KIND.shop
}
/** 켜져 있는 창문 비율 */
const LIT_RATIO = 0.15
/** 고층 건물은 한 층 전체가 켜진다. 켜진 층 비율 */
const TOWER_LIT_RATIO = 0.2
/** 벽에서 살짝 띄운다 (벽과 겹쳐 깜빡이지 않게) */
const WINDOW_OFFSET = 0.08
/** 타일 하나에 최대 창문 수 */
const MAX_WINDOWS = 3000
const WINDOW_COLORS = ['#ffd27a', '#ffe7a8', '#fff3d1', '#ffc56b'].map((c) => new Color(c))
const OFFICE_COLORS = ['#eaf2ff', '#fff6dc', '#dfeaff'].map((c) => new Color(c))

/** 같은 건물은 늘 같은 모양이 되게 하는 가벼운 해시 (0~1) */
function hash(a: number, b: number, c: number, d: number) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647 + d * 1274126177) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** 외곽선을 반시계 방향 점 목록으로 */
function outline(flat: number[]): Vector2[] | null {
  const pts: Vector2[] = []
  for (let k = 0; k + 1 < flat.length; k += 2) pts.push(new Vector2(flat[k], flat[k + 1]))
  if (pts.length < 3) return null
  // 반시계 방향으로 맞춰야 지붕은 위, 벽은 바깥을 향한다
  if (ShapeUtils.isClockWise(pts)) pts.reverse()
  return pts
}

function centroid(pts: Vector2[]) {
  const c = new Vector2()
  for (const p of pts) c.add(p)
  return c.divideScalar(pts.length)
}

/** 점이 외곽선 안에 있는지 */
function contains(pts: Vector2[], x: number, y: number) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]
    const b = pts[j]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

class GeometryBuilder {
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  /**
   * 벽 무늬용 (벽 따라 m, 바닥에서 높이 m, 벽 길이 m, 종류 + 10 × 건물 높이). 무늬 없는 면은 0
   * (surfaceShaders.addFacade)
   */
  faces: number[] = []

  push(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: Color, fu = 0, fh = 0, flen = 0, fcode = 0) {
    this.positions.push(x, y, z)
    this.normals.push(nx, ny, nz)
    this.colors.push(c.r, c.g, c.b)
    this.faces.push(fu, fh, flen, fcode)
  }

  /** 외곽선을 중심 기준 scale배 한 지붕 */
  roof(pts: Vector2[], y: number, c: Color, center = centroid(pts), scale = 1) {
    const at = (p: Vector2) => [center.x + (p.x - center.x) * scale, -(center.y + (p.y - center.y) * scale)]
    for (const tri of ShapeUtils.triangulateShape(pts, [])) {
      for (const idx of tri) {
        const [x, z] = at(pts[idx])
        this.push(x, y, z, 0, 1, 0, c)
      }
    }
  }

  /** y0~y1 사이 벽 한 바퀴. 위아래 외곽선을 중심 기준 s0, s1배로 줄일 수 있다 (가늘어지는 탑) */
  walls(pts: Vector2[], y0: number, y1: number, c: Color, center = centroid(pts), s0 = 1, s1 = 1, facade?: { base: number; kind: number; height: number }) {
    const at = (p: Vector2, s: number) => [center.x + (p.x - center.x) * s, -(center.y + (p.y - center.y) * s)]
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j]
      const b = pts[(j + 1) % pts.length]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len === 0) continue
      // 반시계 외곽선에서 바깥쪽 법선은 진행 방향의 오른쪽
      const nx = (b.y - a.y) / len
      const nz = (b.x - a.x) / len
      const [ax0, az0] = at(a, s0)
      const [bx0, bz0] = at(b, s0)
      const [ax1, az1] = at(a, s1)
      const [bx1, bz1] = at(b, s1)
      // 무늬: 벽마다 0부터 (밤 창문 불빛과 같은 자리)
      const h0 = facade ? y0 - facade.base : 0
      const h1 = facade ? y1 - facade.base : 0
      const L = facade ? len : 0
      const code = facade ? facade.kind + 10 * Math.round(facade.height) : 0
      this.push(ax0, y0, az0, nx, 0, nz, c, 0, h0, L, code)
      this.push(bx0, y0, bz0, nx, 0, nz, c, L, h0, L, code)
      this.push(bx1, y1, bz1, nx, 0, nz, c, L, h1, L, code)
      this.push(ax0, y0, az0, nx, 0, nz, c, 0, h0, L, code)
      this.push(bx1, y1, bz1, nx, 0, nz, c, L, h1, L, code)
      this.push(ax1, y1, az1, nx, 0, nz, c, 0, h1, L, code)
    }
  }

  build(): BufferGeometry | null {
    if (this.positions.length === 0) return null
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3))
    geometry.setAttribute('aFace', new BufferAttribute(new Float32Array(this.faces), 4))
    return geometry
  }
}

/** [높이, 외곽선, 번호, 바닥 해발, 종류] */
type Low = [number, Vector2[], number, number, number]

interface Tower {
  pts: Vector2[]
  center: Vector2
  height: number
  /** 바닥 해발 */
  base: number
  style: Required<TowerStyle>
  seed: number
}

/** 높이 t(0~1)에서 외곽선 크기. 위로 갈수록 부드럽게 가늘어진다 */
const taper = (style: Required<TowerStyle>, t: number) => 1 - (1 - style.topScale) * t ** 1.4

/** 일반 건물과 고층 건물(랜드마크 포함)을 나눈다 */
function classify(buildings: Array<[number, number[]]>, kinds: number[], origin: LatLng | undefined, tileKey: string) {
  const landmarks = origin ? LANDMARKS.map((l) => ({ ...l, at: project(l.latLng, origin) })) : []
  const low: Low[] = []
  const towers: Tower[] = []
  buildings.forEach(([height, flat], i) => {
    const pts = outline(flat)
    if (!pts) return
    const landmark = landmarks.find((l) => contains(pts, l.at.x, l.at.y))
    const h = landmark?.height ?? height
    // 바닥은 외곽선 꼭짓점 중 가장 낮은 땅
    let base = Infinity
    for (const p of pts) base = Math.min(base, terrainHeightAt(p.x, p.y, tileKey))
    const kind = landmark ? KIND.office : kinds[i] || guessKind(h, pts)
    // 유리 외벽: 랜드마크, 20m 넘는 오피스
    if (!landmark && !(kind === KIND.office && h >= 20)) return low.push([h, pts, i, base, kind])
    const [glass, band] = TOWER_PALETTE[i % TOWER_PALETTE.length]
    const style = { glass, band, roof: '#e4e9f0', topScale: 1, spire: 0, ...landmark?.style }
    towers.push({ pts, center: centroid(pts), height: h, base, style, seed: i })
  })
  return { low, towers }
}

/** 일반 건물: 지붕은 외곽선을 삼각분할하고, 벽은 변마다 사각형을 세운다 */
function buildLow(low: Low[], out: GeometryBuilder) {
  const roof = new Color()
  const wall = new Color()
  for (const [height, pts, i, base, kind] of low) {
    const look = LOOKS[kind] ?? LOOKS[KIND.unknown]
    wall.set(look.walls[i % look.walls.length])
    if (kind === KIND.unknown || kind === KIND.religious) wall.multiplyScalar(WALL_SHADE)
    roof.set(look.roofs[i % look.roofs.length])
    const top = base + height
    const center = centroid(pts)
    out.walls(pts, base - SINK_M, top, wall, center, 1, 1, { base, kind, height })
    if (kind === KIND.house && height <= 9 && pts.length <= 8 && polygonArea(pts) < 260) {
      // 단독주택: 처마가 조금 나온 모임지붕
      out.walls(pts, top, top + 1.8, roof, center, 1.06, 0.04)
      out.roof(pts, top, roof.clone().multiplyScalar(0.8), center, 1.06)
      continue
    }
    out.roof(pts, top, roof, center)
    if (kind === KIND.apartment && height >= 15) {
      // 옥탑(계단실·물탱크): 지붕 가운데 작은 상자
      const c = roof.clone().lerp(wall, 0.5)
      out.walls(pts, top, top + 3.2, c, center, 0.28, 0.28)
      out.roof(pts, top + 3.2, c, center, 0.28)
    } else if (kind === KIND.shop || kind === KIND.public) {
      // 옥상 난간
      out.walls(pts, top, top + 0.9, wall, center, 1, 1)
    }
  }
}

/** 고층 건물: 층마다 유리와 띠를 번갈아 쌓고, 꼭대기에 옥탑·안테나를 올린다. 항공등 자리를 돌려준다 */
function buildTowers(towers: Tower[], out: GeometryBuilder): number[] {
  const beacons: number[] = []
  const glass = new Color()
  const band = new Color()
  const c = new Color()
  for (const { pts, center, height, base, style } of towers) {
    glass.set(style.glass)
    band.set(style.band)
    const bands = Math.max(1, Math.min(TOWER_MAX_BANDS, Math.round(height / TOWER_FLOOR_M)))
    const step = height / bands
    for (let k = 0; k < bands; k++) {
      const y0 = k * step
      const ySplit = y0 + step * 0.78
      const y1 = y0 + step
      const s0 = taper(style, y0 / height)
      const sSplit = taper(style, ySplit / height)
      const s1 = taper(style, y1 / height)
      out.walls(pts, base + y0 - (k === 0 ? SINK_M : 0), base + ySplit, c.copy(glass).lerp(GLASS_SKY, (y0 / height) * 0.4), center, s0, sSplit)
      out.walls(pts, base + ySplit, base + y1, band, center, sSplit, s1)
    }
    const top = taper(style, 1)
    const roofY = base + height
    out.roof(pts, roofY, c.set(style.band), center, top)
    // 옥탑: 조금 안쪽으로 들인 상자
    const crownH = Math.max(3, height * 0.025)
    c.set(style.roof)
    out.walls(pts, roofY, roofY + crownH, c, center, top * 0.8, top * 0.8)
    out.roof(pts, roofY + crownH, c, center, top * 0.8)
    let peak = roofY + crownH
    if (style.spire > 0) {
      // 외곽선을 한 점으로 모아 뾰족하게
      out.walls(pts, peak, peak + style.spire, c, center, top * 0.8, 0.01)
      peak += style.spire
    } else if (height >= ANTENNA_MIN_M) {
      const antenna = height * 0.08
      const r = 0.7
      const square = [new Vector2(-r, -r), new Vector2(r, -r), new Vector2(r, r), new Vector2(-r, r)].map((p) => p.add(center))
      out.walls(square, peak, peak + antenna, c.set('#94a3b8'), center)
      peak += antenna
    }
    if (height >= BEACON_MIN_M) beacons.push(center.x, peak + 0.6, -center.y)
  }
  return beacons
}

/** 밤에 켜지는 창문. 일반 건물은 창문 몇 개씩, 고층 건물은 몇 층씩 통째로 */
function buildWindows(low: Low[], towers: Tower[]): BufferGeometry | null {
  const positions: number[] = []
  const colors: number[] = []
  let count = 0

  const quad = (ax: number, ay: number, bx: number, by: number, y0: number, y1: number, ux: number, uy: number, color: Color) => {
    // 바깥(진행 방향 오른쪽)으로 조금 띄운다
    const ox = uy * WINDOW_OFFSET
    const oy = -ux * WINDOW_OFFSET
    const x0 = ax + ox
    const z0 = -(ay + oy)
    const x1 = bx + ox
    const z1 = -(by + oy)
    positions.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z0)
    for (let v = 0; v < 6; v++) colors.push(color.r, color.g, color.b)
  }

  for (const [height, pts, i, base, kind] of low) {
    // 벽 무늬(surfaceShaders.addFacade)의 창문 자리와 같게
    const w = WINDOWS[kind] ?? WINDOWS[KIND.unknown]
    if (!w) continue
    const floors = Math.floor(height / w.floor)
    for (let j = 0; j < pts.length && floors > 0; j++) {
      const a = pts[j]
      const b = pts[(j + 1) % pts.length]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      const cols = Math.floor(len / w.gap)
      if (cols < 1) continue
      const ux = (b.x - a.x) / len
      const uy = (b.y - a.y) / len
      const cw = len / cols
      const width = w.width(cw)
      for (let f = w.firstFloor(height); f < floors; f++) {
        const y0 = base + f * w.floor + w.y0
        for (let c = 0; c < cols; c++) {
          const r = hash(i, j, f, c)
          if (r > LIT_RATIO) continue
          if (count++ >= MAX_WINDOWS) return finish()
          const mid = (c + 0.5) * cw
          const s0 = mid - width / 2
          const s1 = mid + width / 2
          const color = WINDOW_COLORS[Math.floor((r / LIT_RATIO) * WINDOW_COLORS.length) % WINDOW_COLORS.length]
          quad(a.x + ux * s0, a.y + uy * s0, a.x + ux * s1, a.y + uy * s1, y0, base + f * w.floor + w.y1, ux, uy, color)
        }
      }
    }
  }

  for (const { pts, center, height, base, style, seed } of towers) {
    const floors = Math.floor(height / TOWER_FLOOR_M)
    for (let f = 1; f < floors; f++) {
      const r = hash(seed, f, 7, 3)
      if (r > TOWER_LIT_RATIO) continue
      const y = f * TOWER_FLOOR_M + 0.8
      const y0 = base + y
      const s = taper(style, y / height)
      const color = OFFICE_COLORS[Math.floor((r / TOWER_LIT_RATIO) * OFFICE_COLORS.length) % OFFICE_COLORS.length]
      for (let j = 0; j < pts.length; j++) {
        const a = pts[j]
        const b = pts[(j + 1) % pts.length]
        const len = Math.hypot(b.x - a.x, b.y - a.y)
        if (len === 0) continue
        if (count++ >= MAX_WINDOWS) return finish()
        const ax = center.x + (a.x - center.x) * s
        const ay = center.y + (a.y - center.y) * s
        const bx = center.x + (b.x - center.x) * s
        const by = center.y + (b.y - center.y) * s
        quad(ax, ay, bx, by, y0, y0 + 1.6, (b.x - a.x) / len, (b.y - a.y) / len, color)
      }
    }
  }
  return finish()

  function finish() {
    if (positions.length === 0) return null
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
    return geometry
  }
}

/** 항공등: 작은 상자 */
function buildBeacons(points: number[]): BufferGeometry | null {
  if (points.length === 0) return null
  const out = new GeometryBuilder()
  const red = new Color('#ff3b3b')
  const r = 0.9
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i], points[i + 1], -points[i + 2]]
    const square = [new Vector2(x - r, z - r), new Vector2(x + r, z - r), new Vector2(x + r, z + r), new Vector2(x - r, z + r)]
    out.walls(square, y - r, y + r, red)
    out.roof(square, y + r, red)
  }
  return out.build()
}

/** 건물 몸체 재질. 모든 타일이 같이 쓴다 (타일마다 재질을 새로 만들지 않게) */
const BODY_MATERIAL = new MeshLambertMaterial({ vertexColors: true })
addFacade(BODY_MATERIAL)

/**
 * 타일 하나의 건물을 합친다 (드로우콜을 줄이려고).
 * 일반 건물·고층 건물 몸체 / 밤 창문 / 항공등 세 덩어리.
 */
export function BuildingMesh({ buildings, kinds, tileKey }: { buildings: Array<[number, number[]]>; kinds: number[]; tileKey: string }) {
  const origin = useMapTiles((s) => s.origin)
  const { body, windows, beacons } = useMemo(() => {
    const { low, towers } = classify(buildings, kinds, origin, tileKey)
    const out = new GeometryBuilder()
    buildLow(low, out)
    const beaconPoints = buildTowers(towers, out)
    return { body: out.build(), windows: buildWindows(low, towers), beacons: buildBeacons(beaconPoints) }
  }, [buildings, kinds, origin, tileKey])
  useEffect(
    () => () => {
      body?.dispose()
      windows?.dispose()
      beacons?.dispose()
    },
    [body, windows, beacons],
  )

  return (
    <>
      {body && <mesh geometry={body} material={BODY_MATERIAL} />}
      {/* 재질은 모든 타일이 같이 쓴다. 낮에는 DayNight가 숨긴다 */}
      {windows && <mesh geometry={windows} material={nightMaterials.window} />}
      {beacons && <mesh geometry={beacons} material={nightMaterials.beacon} />}
    </>
  )
}
