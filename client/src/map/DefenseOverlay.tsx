import { memo, useEffect, useMemo, useState } from 'react'
import { useFrame } from '@react-three/fiber/native'
import { MeshBasicMaterial, type BufferGeometry } from 'three'
import type { DefenseMap, StoreKind, Vec2 } from '@udongdi/shared/types'
import { barricadeLine, EdgeState, type Barricade } from '@udongdi/shared/defense'
import { useGame } from '../store/game'
import { useDefense, type StoreFilter } from '../store/defense'
import { buildRibbon } from './RoadMesh'
import { heightAt } from './terrain'
import type { CameraRig } from './cameraRig'

/**
 * 1단계 지도 검증 화면의 3D 표시 (개발용). 건물에 가려지지 않게 깊이 검사 없이 맨 위에 그린다.
 *  - 길: 빨강 = 외곽에서 몬스터가 닿음, 청록 = 바리게이트로 막혀 안전, 회색 = 원래 외곽과 안 이어짐, 흰색 = 바리게이트에 끊김
 *  - 노랑 막대 = 바리게이트, 흰 원 = 맵 외곽 (반경 DEFENSE_RADIUS_M)
 *  - 가게 건물 윤곽: 하늘색 = 편의점, 보라 = 마트, 주황 = 대형마트
 */

export const EDGE_COLORS = { reached: '#ef4444', safe: '#14b8a6', detached: '#9ca3af', cut: '#ffffff' }
export const STORE_COLORS: Record<StoreKind, string> = { small: '#38bdf8', mid: '#a855f7', big: '#f97316' }
const BARRICADE_COLOR = '#facc15'
const RING_COLOR = '#ffffff'

/** 멀리서도 보이게 카메라 거리에 따라 선 굵기(m)를 몇 단계로 바꾼다 (바뀔 때만 다시 만든다) */
function widthFor(distance: number) {
  if (distance < 600) return 4
  if (distance < 1500) return 8
  if (distance < 3500) return 16
  return 30
}

const material = (color: string, order: number) => {
  const m = new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.92 })
  return { m, order }
}
const MATERIALS = {
  detached: material(EDGE_COLORS.detached, 10),
  safe: material(EDGE_COLORS.safe, 11),
  reached: material(EDGE_COLORS.reached, 12),
  cut: material(EDGE_COLORS.cut, 13),
  ring: material(RING_COLOR, 9),
  barricade: material(BARRICADE_COLOR, 15),
  small: material(STORE_COLORS.small, 14),
  mid: material(STORE_COLORS.mid, 14),
  big: material(STORE_COLORS.big, 14),
}
type Layer = keyof typeof MATERIALS

const LIFT = 1.5

function edgeSegments(points: number[], out: Array<[Vec2, Vec2]>) {
  for (let k = 0; k + 3 < points.length; k += 2) out.push([{ x: points[k], y: points[k + 1] }, { x: points[k + 2], y: points[k + 3] }])
}

function ringSegments(ring: number[], out: Array<[Vec2, Vec2]>) {
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) out.push([{ x: ring[j], y: ring[j + 1] }, { x: ring[i], y: ring[i + 1] }])
}

function circleSegments(radius: number): Array<[Vec2, Vec2]> {
  const n = 160
  const out: Array<[Vec2, Vec2]> = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const b = ((i + 1) / n) * Math.PI * 2
    out.push([
      { x: Math.cos(a) * radius, y: Math.sin(a) * radius },
      { x: Math.cos(b) * radius, y: Math.sin(b) * radius },
    ])
  }
  return out
}

/** 가게 표시: 붙인 건물 지붕 윤곽, 건물이 없으면 가게 점에 작은 네모 */
function storeGeometry(map: DefenseMap, filter: StoreFilter, kind: StoreKind, width: number): BufferGeometry[] {
  if (filter === 'none') return []
  const out: BufferGeometry[] = []
  const flat: Array<[Vec2, Vec2]> = []
  for (const s of map.stores) {
    if (s.kind !== kind || (filter !== 'all' && s.source !== filter)) continue
    if (s.building) {
      const segs: Array<[Vec2, Vec2]> = []
      ringSegments(s.building.ring, segs)
      const h = s.building.height
      out.push(buildRibbon(segs, width * 0.8, LIFT, undefined, (x, y, hint) => heightAt(x, y, hint) + h))
    } else {
      const r = 8
      ringSegments([s.x - r, s.y - r, s.x + r, s.y - r, s.x + r, s.y + r, s.x - r, s.y + r], flat)
    }
  }
  if (flat.length > 0) out.push(buildRibbon(flat, width * 0.8, LIFT))
  return out
}

const Overlay = memo(function Overlay({ width }: { width: number }) {
  const map = useDefense((s) => s.map)
  const result = useDefense((s) => s.result)
  const barricades = useDefense((s) => s.barricades)
  const filter = useDefense((s) => s.storeFilter)

  const layers = useMemo(() => {
    if (!map || !result) return []
    const groups: Record<'detached' | 'safe' | 'reached' | 'cut', Array<[Vec2, Vec2]>> = { detached: [], safe: [], reached: [], cut: [] }
    map.edges.forEach((e, i) => {
      const state = result.edges[i]
      const key = state === EdgeState.Reached ? 'reached' : state === EdgeState.Safe ? 'safe' : state === EdgeState.Cut ? 'cut' : 'detached'
      edgeSegments(e.points, groups[key])
    })
    const list: Array<{ layer: Layer; geometry: BufferGeometry }> = []
    for (const key of ['detached', 'safe', 'reached', 'cut'] as const) {
      if (groups[key].length > 0) list.push({ layer: key, geometry: buildRibbon(groups[key], width, LIFT) })
    }
    list.push({ layer: 'ring', geometry: buildRibbon(circleSegments(map.radiusM), width * 1.5, LIFT) })
    const bars = barricades.map((b: Barricade) => {
      const [x1, y1, x2, y2] = barricadeLine(b)
      return [{ x: x1, y: y1 }, { x: x2, y: y2 }] as [Vec2, Vec2]
    })
    if (bars.length > 0) list.push({ layer: 'barricade', geometry: buildRibbon(bars, Math.max(6, width * 1.6), LIFT + 0.5) })
    for (const kind of ['small', 'mid', 'big'] as const) {
      for (const geometry of storeGeometry(map, filter, kind, width)) list.push({ layer: kind, geometry })
    }
    return list
  }, [map, result, barricades, filter, width])

  useEffect(() => () => layers.forEach((l) => l.geometry.dispose()), [layers])

  return (
    <>
      {layers.map(({ layer, geometry }, i) => (
        <mesh key={`${layer}-${i}`} geometry={geometry} material={MATERIALS[layer].m} renderOrder={MATERIALS[layer].order} frustumCulled={false} />
      ))}
    </>
  )
})

/** 검증 화면일 때만. 카메라 거리 단계가 바뀔 때만 선을 다시 만든다 */
export const DefenseOverlay = memo(function DefenseOverlay({ rig }: { rig: CameraRig }) {
  const status = useGame((s) => s.status)
  const [width, setWidth] = useState(() => widthFor(rig.distance))
  useFrame(() => {
    const w = widthFor(rig.distance)
    if (w !== width) setWidth(w)
  })
  if (status !== 'verify') return null
  return <Overlay width={width} />
})
