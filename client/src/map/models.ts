import { BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, SphereGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { StoreKind } from '@udongdi/shared/types'

/**
 * 게임 화면 3D 모델 (코드로 만드는 로우폴리). 부품마다 색을 꼭짓점 색으로 굽고 하나로 합쳐
 * 모델 하나가 그리기 한 번이 되게 한다 (몬스터 수백 마리도 InstancedMesh 하나).
 * 기준: 발(바닥)이 y=0, 앞이 +x, 위가 +y. 크기는 1 = 1m.
 */

interface PartOpts {
  /** 회전 (라디안, x→y→z 순) */
  rx?: number
  ry?: number
  rz?: number
}

class Builder {
  private parts: BufferGeometry[] = []
  private c = new Color()

  add(geo: BufferGeometry, color: string, x: number, y: number, z: number, o: PartOpts = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo
    if (g !== geo) geo.dispose()
    if (o.rx) g.rotateX(o.rx)
    if (o.ry) g.rotateY(o.ry)
    if (o.rz) g.rotateZ(o.rz)
    g.translate(x, y, z)
    g.deleteAttribute('uv')
    this.c.set(color)
    const n = g.attributes.position.count
    const col = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      col[i * 3] = this.c.r
      col[i * 3 + 1] = this.c.g
      col[i * 3 + 2] = this.c.b
    }
    g.setAttribute('color', new BufferAttribute(col, 3))
    this.parts.push(g)
    return this
  }

  box(w: number, h: number, d: number, color: string, x: number, y: number, z: number, o?: PartOpts) {
    return this.add(new BoxGeometry(w, h, d), color, x, y, z, o)
  }

  cyl(rTop: number, rBottom: number, h: number, seg: number, color: string, x: number, y: number, z: number, o?: PartOpts) {
    return this.add(new CylinderGeometry(rTop, rBottom, h, seg), color, x, y, z, o)
  }

  cone(r: number, h: number, seg: number, color: string, x: number, y: number, z: number, o?: PartOpts) {
    return this.add(new ConeGeometry(r, h, seg), color, x, y, z, o)
  }

  ball(r: number, color: string, x: number, y: number, z: number, seg = 6) {
    return this.add(new SphereGeometry(r, seg, Math.max(3, seg - 2)), color, x, y, z)
  }

  /** 삼각 지붕: 길이 방향이 z, 바닥 폭 w, 높이 h */
  roof(w: number, h: number, len: number, color: string, x: number, y: number, z: number, o?: PartOpts) {
    const g = new CylinderGeometry(1, 1, len, 3, 1)
    // 세모 단면이 위로 뾰족하게: 축을 z로 눕히고 폭·높이 맞추기
    g.rotateX(Math.PI / 2)
    g.rotateZ(Math.PI / 2)
    g.computeBoundingBox()
    const bb = g.boundingBox!
    g.translate(0, -bb.min.y, 0)
    g.scale(w / (bb.max.x - bb.min.x), h / (bb.max.y - bb.min.y), 1)
    return this.add(g, color, x, y, z, o)
  }

  build(): BufferGeometry {
    const g = mergeGeometries(this.parts)!
    this.parts.forEach((p) => p.dispose())
    this.parts = []
    g.computeVertexNormals()
    return g
  }
}

const SKIN = '#f6c9a0'

/** 동네 괴물: 빨간 몸에 뿔, 노란 눈, 앞으로 뻗은 팔과 발톱. 키 약 2.3 */
export function monsterGeometry(): BufferGeometry {
  const b = new Builder()
  for (const z of [-0.26, 0.26]) {
    b.box(0.32, 0.7, 0.32, '#7f1d1d', -0.05, 0.35, z)
    b.box(0.45, 0.14, 0.4, '#450a0a', 0.05, 0.07, z)
  }
  b.box(0.95, 0.95, 0.95, '#dc2626', 0.05, 1.15, 0, { rz: -0.35 })
  b.box(0.5, 0.6, 1.0, '#fca5a5', 0.32, 1.05, 0, { rz: -0.35 })
  b.box(0.8, 0.72, 0.8, '#ef4444', 0.45, 1.82, 0)
  for (const z of [-0.19, 0.19]) {
    b.box(0.1, 0.16, 0.16, '#fde047', 0.86, 1.95, z)
    b.cone(0.1, 0.42, 5, '#fef3c7', 0.4, 2.35, z * 1.4, { rx: z > 0 ? 0.5 : -0.5 })
  }
  b.box(0.06, 0.12, 0.5, '#450a0a', 0.86, 1.68, 0)
  for (const z of [-0.14, 0, 0.14]) b.cone(0.05, 0.14, 3, '#ffffff', 0.88, 1.66, z, { rz: Math.PI })
  for (const z of [-0.62, 0.62]) {
    b.box(0.85, 0.24, 0.24, '#b91c1c', 0.45, 1.35, z, { rz: 0.15 })
    for (const dz of [-0.07, 0.07]) b.cone(0.05, 0.22, 3, '#fef3c7', 0.95, 1.43, z + dz, { rz: -Math.PI / 2 })
  }
  return b.build()
}

/** 보스: 보라 몸에 가시 등, 왕관, 빨간 눈. 키 약 2.6 (그릴 때 크게 키운다) */
export function bossGeometry(): BufferGeometry {
  const b = new Builder()
  for (const z of [-0.35, 0.35]) b.box(0.45, 0.8, 0.45, '#2e1065', 0, 0.4, z)
  b.box(1.3, 1.2, 1.3, '#6d28d9', 0, 1.4, 0, { rz: -0.2 })
  b.box(0.6, 0.8, 1.1, '#c4b5fd', 0.45, 1.3, 0, { rz: -0.2 })
  for (let i = 0; i < 4; i++) b.cone(0.16, 0.6, 4, '#f5f5f4', -0.6 + i * 0.05, 1.3 + i * 0.3, 0, { rz: 1.2 })
  b.box(1.0, 0.85, 0.95, '#7c3aed', 0.45, 2.3, 0)
  for (const z of [-0.24, 0.24]) {
    b.box(0.1, 0.18, 0.2, '#ef4444', 0.96, 2.42, z)
    b.cone(0.13, 0.55, 5, '#f5f5f4', 0.35, 2.95, z * 1.6, { rx: z > 0 ? 0.6 : -0.6 })
  }
  b.cyl(0.42, 0.42, 0.25, 8, '#facc15', 0.45, 2.85, 0)
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    b.cone(0.08, 0.25, 4, '#facc15', 0.45 + Math.cos(a) * 0.36, 3.08, Math.sin(a) * 0.36)
  }
  b.box(0.06, 0.15, 0.7, '#1e1b4b', 0.96, 2.06, 0)
  for (const z of [-0.85, 0.85]) {
    b.box(1.1, 0.36, 0.36, '#5b21b6', 0.5, 1.6, z, { rz: 0.2 })
    b.ball(0.28, '#4c1d95', 1.1, 1.72, z)
  }
  return b.build()
}

/** 병사: 철모, 하늘색 군복, 앞으로 든 총, 배낭. 키 약 2 */
export function troopGeometry(): BufferGeometry {
  const b = new Builder()
  for (const z of [-0.15, 0.15]) {
    b.box(0.22, 0.75, 0.22, '#1e3a8a', 0, 0.37, z)
    b.box(0.32, 0.14, 0.24, '#111827', 0.05, 0.07, z)
  }
  b.box(0.42, 0.7, 0.58, '#0ea5e9', 0, 1.1, 0)
  b.box(0.44, 0.1, 0.6, '#78350f', 0, 0.8, 0)
  b.box(0.3, 0.5, 0.45, '#57534e', -0.32, 1.15, 0)
  b.box(0.4, 0.4, 0.4, SKIN, 0.02, 1.68, 0)
  b.box(0.06, 0.06, 0.24, '#1f2937', 0.23, 1.72, 0)
  b.box(0.5, 0.2, 0.5, '#365314', 0, 1.92, 0)
  b.box(0.62, 0.05, 0.6, '#3f6212', 0.04, 1.83, 0)
  // 팔과 총
  b.box(0.45, 0.16, 0.16, '#0284c7', 0.2, 1.2, 0.33, { ry: 0.25 })
  b.box(0.45, 0.16, 0.16, '#0284c7', 0.2, 1.2, -0.33, { ry: -0.5 })
  b.box(1.0, 0.1, 0.1, '#1f2937', 0.5, 1.28, 0.12)
  b.box(0.3, 0.14, 0.12, '#78350f', 0.05, 1.22, 0.12)
  return b.build()
}

/** 작업자: 노란 안전모, 주황 조끼(반사띠), 청바지, 렌치. 키 약 1.9 */
export function workerGeometry(): BufferGeometry {
  const b = new Builder()
  for (const z of [-0.15, 0.15]) {
    b.box(0.22, 0.72, 0.22, '#1d4ed8', 0, 0.36, z)
    b.box(0.32, 0.14, 0.24, '#78350f', 0.05, 0.07, z)
  }
  b.box(0.42, 0.68, 0.56, '#f97316', 0, 1.06, 0)
  b.box(0.44, 0.08, 0.58, '#f8fafc', 0, 1.0, 0)
  b.box(0.44, 0.08, 0.58, '#f8fafc', 0, 1.22, 0)
  b.box(0.38, 0.38, 0.38, SKIN, 0.02, 1.6, 0)
  b.box(0.06, 0.06, 0.22, '#1f2937', 0.22, 1.64, 0)
  b.cyl(0.25, 0.28, 0.2, 8, '#facc15', 0, 1.88, 0)
  b.box(0.7, 0.04, 0.6, '#eab308', 0.08, 1.79, 0)
  for (const z of [-0.33, 0.33]) b.box(0.18, 0.5, 0.15, '#ea580c', 0.05, 1.05, z, { rz: z > 0 ? -0.6 : 0.3 })
  b.box(0.12, 0.6, 0.1, '#9ca3af', 0.32, 0.92, 0.36, { rz: 0.9 })
  b.box(0.2, 0.16, 0.12, '#6b7280', 0.56, 1.12, 0.36, { rz: 0.9 })
  return b.build()
}

/** 내 캐릭터: 파란 갑옷, 빨간 망토, 금빛 투구와 깃털, 방패와 칼. 키 약 2.2 */
export function heroGeometry(): BufferGeometry {
  const b = new Builder()
  for (const z of [-0.17, 0.17]) {
    b.box(0.25, 0.8, 0.25, '#1e3a8a', 0, 0.4, z)
    b.box(0.36, 0.16, 0.28, '#78350f', 0.05, 0.08, z)
  }
  b.box(0.48, 0.78, 0.64, '#2563eb', 0, 1.18, 0)
  b.box(0.5, 0.12, 0.66, '#facc15', 0, 0.86, 0)
  b.box(0.08, 1.2, 0.7, '#dc2626', -0.3, 1.05, 0, { rz: -0.12 })
  b.box(0.42, 0.42, 0.42, SKIN, 0.02, 1.8, 0)
  b.box(0.06, 0.07, 0.26, '#1f2937', 0.24, 1.84, 0)
  b.cyl(0.26, 0.3, 0.26, 8, '#facc15', 0, 2.07, 0)
  b.cone(0.1, 0.45, 5, '#ffffff', -0.05, 2.38, 0, { rz: 0.3 })
  // 방패 (왼쪽 = +z 쪽)
  b.cyl(0.38, 0.38, 0.08, 8, '#1d4ed8', 0.15, 1.15, 0.42, { rx: Math.PI / 2 })
  b.cyl(0.18, 0.18, 0.1, 8, '#facc15', 0.15, 1.15, 0.47, { rx: Math.PI / 2 })
  // 칼 (오른손)
  b.box(0.18, 0.18, 0.16, '#2563eb', 0.15, 1.15, -0.4)
  b.box(1.0, 0.1, 0.05, '#e5e7eb', 0.75, 1.25, -0.42, { rz: 0.35 })
  b.box(0.08, 0.3, 0.08, '#facc15', 0.3, 1.1, -0.42)
  return b.build()
}

/** 슈팅 모드 주인공: 모자 쓴 동네 사람, 후드티, 두 손으로 든 비비탄 총. 키 약 1.8 (실제 크기) */
export function gunnerGeometry(): BufferGeometry {
  const b = new Builder()
  for (const z of [-0.13, 0.13]) {
    b.box(0.2, 0.8, 0.2, '#334155', 0, 0.4, z)
    b.box(0.3, 0.12, 0.22, '#f8fafc', 0.04, 0.06, z)
  }
  b.box(0.36, 0.62, 0.5, '#ef4444', 0, 1.1, 0)
  b.box(0.2, 0.3, 0.42, '#dc2626', -0.22, 1.3, 0)
  b.box(0.34, 0.34, 0.34, SKIN, 0.02, 1.6, 0)
  b.box(0.38, 0.12, 0.38, '#1e3a8a', 0, 1.8, 0)
  b.box(0.22, 0.05, 0.34, '#1e3a8a', 0.24, 1.75, 0)
  // 두 팔을 앞으로, 총
  b.box(0.42, 0.13, 0.13, '#ef4444', 0.2, 1.22, 0.2, { ry: 0.35 })
  b.box(0.42, 0.13, 0.13, '#ef4444', 0.2, 1.22, -0.12, { ry: -0.2 })
  b.box(0.75, 0.12, 0.1, '#1f2937', 0.5, 1.28, 0.04)
  b.box(0.18, 0.2, 0.08, '#1f2937', 0.3, 1.16, 0.04)
  b.box(0.12, 0.1, 0.12, '#f97316', 0.88, 1.28, 0.04)
  return b.build()
}

/** 회전 우산: 펼친 우산 (위에서 봐도 잘 보이게 알록달록) */
export function umbrellaGeometry(): BufferGeometry {
  const b = new Builder()
  b.cone(0.75, 0.4, 8, '#a78bfa', 0, 1.6, 0)
  b.cone(0.5, 0.42, 8, '#f9a8d4', 0, 1.62, 0)
  b.cyl(0.03, 0.03, 1.1, 4, '#374151', 0, 1.0, 0)
  b.box(0.15, 0.04, 0.04, '#374151', 0.06, 0.45, 0)
  return b.build()
}

/** 타워: 돌 받침, 기둥, 파란 띠, 성가퀴, 파란 고깔 지붕과 깃발. 높이 약 19, 반지름 3.5 */
export function towerGeometry(): BufferGeometry {
  const b = new Builder()
  b.cyl(3.0, 3.5, 3, 10, '#94a3b8', 0, 1.5, 0)
  b.cyl(2.6, 2.8, 8, 10, '#e2e8f0', 0, 7, 0)
  b.cyl(2.75, 2.75, 0.7, 10, '#1e40af', 0, 6, 0)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4
    b.box(0.3, 1.4, 0.7, '#1e293b', Math.cos(a) * 2.65, 8.5, Math.sin(a) * 2.65, { ry: -a })
  }
  b.cyl(3.4, 3.0, 1.2, 10, '#94a3b8', 0, 11.6, 0)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    b.box(1.1, 1.3, 1.1, '#cbd5e1', Math.cos(a) * 3.0, 12.85, Math.sin(a) * 3.0, { ry: -a })
  }
  b.cone(3.2, 4.5, 10, '#1d4ed8', 0, 15.6, 0)
  b.cyl(0.12, 0.12, 3, 5, '#78350f', 0, 19.2, 0)
  b.box(1.8, 1.0, 0.1, '#facc15', 0.9, 20.1, 0)
  return b.build()
}

/** 병영: 나무 벽 막사, 초록 지붕, 문, 창문, 깃발. 바닥 10×10, 높이 약 12 */
export function barracksGeometry(): BufferGeometry {
  const b = new Builder()
  b.box(10.4, 0.6, 9.4, '#78716c', 0, 0.3, 0)
  b.box(9.6, 3.8, 8.6, '#e7d7b0', 0, 2.5, 0)
  for (const x of [-4.8, 4.8]) for (const z of [-4.3, 4.3]) b.box(0.6, 4, 0.6, '#92400e', x, 2.6, z)
  b.roof(10.6, 3.2, 9.8, '#0f766e', 0, 4.4, 0, { ry: Math.PI / 2 })
  b.box(0.2, 2.6, 2.2, '#78350f', 4.85, 1.9, 0)
  b.box(0.22, 0.3, 2.6, '#0f766e', 4.9, 3.4, 0)
  for (const z of [-2.8, 2.8]) b.box(0.2, 1.1, 1.3, '#bae6fd', 4.85, 2.6, z)
  for (const x of [-2.5, 2.5]) for (const z of [-4.35, 4.35]) b.box(1.4, 1.1, 0.2, '#bae6fd', x, 2.6, z)
  b.cyl(0.15, 0.15, 6, 5, '#57534e', 3.8, 6.4, 3.8)
  b.box(2.4, 1.4, 0.1, '#14b8a6', 5.0, 8.6, 3.8)
  b.box(0.8, 0.8, 0.12, '#facc15', 4.7, 8.6, 3.8)
  return b.build()
}

/** 무너진 자리: 기운 벽 조각, 그을린 기둥, 벽돌 더미 */
export function ruinGeometry(): BufferGeometry {
  const b = new Builder()
  b.box(9, 0.8, 9, '#3f3f46', 0, 0.4, 0)
  b.box(4, 2.2, 0.6, '#57534e', -2, 1.5, -3.5, { rz: 0.4, ry: 0.2 })
  b.box(0.6, 3, 3.5, '#52525b', 3.6, 1.6, 1, { rx: -0.5 })
  b.box(0.5, 0.5, 6, '#1c1917', 0, 1.3, 0.5, { rx: 0.25, ry: 0.7 })
  b.box(0.5, 0.5, 5, '#292524', -1, 1.0, 2, { ry: -0.6, rz: 0.2 })
  const bricks: Array<[number, number, number]> = [
    [2, 1, -2],
    [-3, 0.9, 1.5],
    [1, 1.1, 3],
    [-1.5, 1, -1.5],
    [3, 0.9, -3.5],
  ]
  bricks.forEach(([x, y, z], i) => b.box(1.2, 0.6, 0.8, i % 2 ? '#78716c' : '#a8a29e', x, y, z, { ry: i * 0.7 }))
  return b.build()
}

/** 바리게이트 한 칸(길이 1m): 공사장 줄무늬 가림막. x축 방향으로 늘려 쓴다 */
export function barricadeUnitGeometry(): BufferGeometry {
  const b = new Builder()
  b.box(1, 0.5, 0.25, '#f97316', 0, 1.7, 0)
  b.box(1, 0.5, 0.25, '#f8fafc', 0, 1.2, 0)
  b.box(1, 0.45, 0.25, '#f97316', 0, 0.72, 0)
  b.box(1, 0.12, 0.7, '#1f2937', 0, 0.06, 0)
  return b.build()
}

/** 바리게이트 끝 기둥 (경광등 달린) */
export function barricadePostGeometry(): BufferGeometry {
  const b = new Builder()
  b.box(0.7, 0.3, 0.9, '#1f2937', 0, 0.15, 0)
  b.box(0.35, 2.2, 0.35, '#facc15', 0, 1.2, 0)
  b.cyl(0.25, 0.25, 0.35, 8, '#ef4444', 0, 2.5, 0)
  return b.build()
}

export type MarkerKind = StoreKind | 'base'
export type MarkerState = 'free' | 'mine' | 'lost'

const MARKER_COLOR: Record<StoreKind, string> = { small: '#22c55e', mid: '#a855f7', big: '#f97316' }

/**
 * 가게 위에 떠 있는 표시: 지도 핀(아래가 뾰족) 위에 가게 모양.
 * 편의점 = 작은 가게와 줄무늬 차양, 마트 = 넓은 가게와 장바구니, 대형마트 = 두 층 건물과 간판.
 * 본진 = 파란 성(탑 둘과 깃발, 금관). 내 가게는 파랑, 무너진 옛 가게는 회색.
 * 크기는 대략 높이 4, 폭 3 (그릴 때 거리에 맞춰 키운다). 바닥(핀 끝)이 y=0.
 */
export function markerGeometry(kind: MarkerKind, state: MarkerState): BufferGeometry {
  const b = new Builder()
  const main = kind === 'base' ? '#2563eb' : state === 'mine' ? '#2563eb' : state === 'lost' ? '#9ca3af' : MARKER_COLOR[kind]
  const dark = state === 'lost' ? '#4b5563' : '#1e293b'
  // 핀
  b.cone(0.7, 1.4, 8, main, 0, 0.7, 0, { rx: Math.PI })
  b.cyl(1.7, 1.7, 0.35, 12, main, 0, 1.55, 0)
  b.cyl(1.45, 1.45, 0.38, 12, '#ffffff', 0, 1.58, 0)
  const y = 1.75
  if (kind === 'base') {
    b.box(2.2, 1.2, 1.2, '#dbeafe', 0, y + 0.6, 0)
    for (const x of [-1.0, 1.0]) {
      b.box(0.7, 2.0, 0.7, '#bfdbfe', x, y + 1.0, 0)
      b.cone(0.55, 0.8, 4, main, x, y + 2.4, 0, { ry: Math.PI / 4 })
    }
    for (const x of [-0.5, 0, 0.5]) b.box(0.3, 0.3, 1.2, '#bfdbfe', x, y + 1.35, 0)
    b.box(0.6, 0.7, 0.1, dark, 0, y + 0.35, 0.62)
    b.cyl(0.05, 0.05, 1.4, 4, '#78350f', 0, y + 2.0, 0)
    b.box(0.8, 0.5, 0.05, '#facc15', 0.4, y + 2.45, 0)
    // 금관
    b.cyl(0.45, 0.45, 0.25, 8, '#facc15', 0, y + 3.15, 0)
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2
      b.cone(0.1, 0.3, 4, '#facc15', Math.cos(a) * 0.38, y + 3.4, Math.sin(a) * 0.38)
    }
    return b.build()
  }
  if (kind === 'small') {
    b.box(1.6, 1.1, 1.1, '#ffffff', 0, y + 0.55, 0)
    b.box(1.7, 0.35, 1.2, main, 0, y + 1.25, 0)
    for (let i = 0; i < 4; i++) b.box(0.42, 0.12, 0.5, i % 2 ? '#ffffff' : main, -0.63 + i * 0.42, y + 1.0, 0.75, { rx: -0.5 })
    b.box(0.45, 0.75, 0.05, '#bae6fd', -0.35, y + 0.4, 0.56)
    b.box(0.5, 0.5, 0.05, '#bae6fd', 0.4, y + 0.55, 0.56)
  } else if (kind === 'mid') {
    b.box(2.4, 1.3, 1.2, '#ffffff', 0, y + 0.65, 0)
    b.box(2.5, 0.45, 1.3, main, 0, y + 1.5, 0)
    b.box(1.6, 0.6, 0.05, '#bae6fd', 0, y + 0.5, 0.61)
    // 장바구니
    b.box(0.8, 0.5, 0.6, dark, 0.9, y + 1.98, 0)
    b.box(0.85, 0.06, 0.65, main, 0.9, y + 2.26, 0)
    b.box(0.06, 0.4, 0.06, dark, 0.5, y + 2.38, 0)
  } else {
    b.box(2.6, 2.2, 1.5, '#ffffff', 0, y + 1.1, 0)
    b.box(2.7, 0.3, 1.6, main, 0, y + 1.1, 0)
    b.box(2.7, 0.35, 1.6, main, 0, y + 2.35, 0)
    for (const x of [-0.8, 0, 0.8]) {
      b.box(0.5, 0.55, 0.05, '#bae6fd', x, y + 1.7, 0.76)
      b.box(0.5, 0.55, 0.05, '#bae6fd', x, y + 0.55, 0.76)
    }
    b.box(1.4, 0.7, 0.15, main, 0, y + 2.95, 0)
    b.box(1.1, 0.4, 0.17, '#ffffff', 0, y + 2.95, 0)
  }
  return b.build()
}
