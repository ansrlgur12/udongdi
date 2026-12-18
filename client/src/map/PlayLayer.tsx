import { memo, useEffect, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber/native'
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Points,
  PointsMaterial,
  SphereGeometry,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Vec2 } from '@udongdi/shared/types'
import { barricadeEnds, posXY, type World } from '@udongdi/shared/sim'
import { useGame } from '../store/game'
import { prevXY, usePlay } from '../store/play'
import { buildRibbon } from './RoadMesh'
import { heightAt } from './terrain'
import { followTarget, type CameraRig } from './cameraRig'

/**
 * 4단계 게임 화면의 3D: 가게(회색 = 빈 가게, 파랑 = 내 것), 바리게이트, 타워·병영, 몬스터·병력·캐릭터.
 * 판 계산은 store/play가 틱마다 하고, 여기는 매 프레임 틱 사이를 보간해 그린다.
 */

export const PLAY_COLORS = {
  mine: '#2563eb',
  store: '#e5e7eb',
  barricade: '#facc15',
  monster: '#dc2626',
  troop: '#0ea5e9',
  player: '#1d4ed8',
  ring: '#ffffff',
  tower: '#1e40af',
  barracks: '#0f766e',
}

const MONSTER_CAP = 600
const TROOP_CAP = 200
/** 카메라가 이보다 멀면 몬스터를 빨간 점으로 */
const DOT_DISTANCE_M = 800
const LIFT = 1.5

function widthFor(distance: number) {
  if (distance < 400) return 3
  if (distance < 1000) return 6
  if (distance < 2500) return 12
  return 24
}

/** 원뿔 몸 + 공 머리. 발이 y=0, 앞이 +x */
function bodyGeometry(): BufferGeometry {
  const body = new ConeGeometry(0.7, 1.8, 6)
  body.translate(0, 0.9, 0)
  const head = new SphereGeometry(0.45, 6, 4)
  head.translate(0.15, 2.1, 0)
  const g = mergeGeometries([body.toNonIndexed(), head.toNonIndexed()])!
  body.dispose()
  head.dispose()
  return g
}

const overlay = (color: string, order: number) => {
  const m = new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 })
  return { m, order }
}
const MATS = {
  ring: overlay(PLAY_COLORS.ring, 9),
  store: overlay(PLAY_COLORS.store, 10),
  mine: overlay(PLAY_COLORS.mine, 11),
  barricade: overlay(PLAY_COLORS.barricade, 12),
}
type Layer = keyof typeof MATS

function ringSegs(ring: number[], out: Array<[Vec2, Vec2]>) {
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) out.push([{ x: ring[j], y: ring[j + 1] }, { x: ring[i], y: ring[i + 1] }])
}

function circleSegs(radius: number): Array<[Vec2, Vec2]> {
  const out: Array<[Vec2, Vec2]> = []
  const n = 120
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

/** 가게 윤곽·바리게이트·맵 외곽 (구조물이 바뀔 때만 다시 만든다) */
const Structures = memo(function Structures({ world, width }: { world: World; width: number }) {
  const version = usePlay((s) => s.version)
  const layers = useMemo(() => {
    const game = usePlay.getState().game
    if (!game) return []
    const { state } = game
    const list: Array<{ layer: Layer; geometry: BufferGeometry }> = []
    list.push({ layer: 'ring', geometry: buildRibbon(circleSegs(world.map.radiusM), width * 1.5, LIFT) })
    world.stores.forEach((s, i) => {
      const mine = state.stores[i].owner === 0
      const segs: Array<[Vec2, Vec2]> = []
      if (s.building) ringSegs(s.building.ring, segs)
      else ringSegs([s.x - 8, s.y - 8, s.x + 8, s.y - 8, s.x + 8, s.y + 8, s.x - 8, s.y + 8], segs)
      const h = s.building?.height ?? 0
      list.push({
        layer: mine ? 'mine' : 'store',
        geometry: buildRibbon(segs, width * (mine ? 1.4 : 0.8), LIFT, undefined, (x, y, hint) => heightAt(x, y, hint) + h),
      })
    })
    const bars: Array<[Vec2, Vec2]> = []
    for (const b of state.barricades) {
      if (!b.alive) continue
      const [x1, y1, x2, y2] = barricadeEnds(world, b.at.e, b.at.o)
      bars.push([{ x: x1, y: y1 }, { x: x2, y: y2 }])
    }
    if (bars.length > 0) list.push({ layer: 'barricade', geometry: buildRibbon(bars, Math.max(4, width * 1.6), LIFT + 0.5) })
    return list
    // version: 가게 주인·바리게이트가 바뀌면
  }, [world, width, version])
  useEffect(() => () => layers.forEach((l) => l.geometry.dispose()), [layers])

  // 타워·병영: 건물 가운데에 기둥(타워)과 상자(병영)
  const towers = useMemo(() => {
    const game = usePlay.getState().game
    if (!game) return []
    const out: Array<{ i: number; kind: 1 | 2; x: number; y: number; h: number }> = []
    game.state.buildings.forEach((b, i) => {
      if (b.kind === 0) return
      const w = world.buildings[i]
      out.push({ i, kind: b.kind, x: w.x, y: w.y, h: heightAt(w.x, w.y) + w.height })
    })
    return out
  }, [world, version])

  return (
    <>
      {layers.map(({ layer, geometry }, i) => (
        <mesh key={`${layer}-${i}`} geometry={geometry} material={MATS[layer].m} renderOrder={MATS[layer].order} frustumCulled={false} />
      ))}
      {towers.map((t) => (
        <mesh key={t.i} geometry={t.kind === 1 ? TOWER_GEO : BARRACKS_GEO} material={t.kind === 1 ? TOWER_MAT : BARRACKS_MAT} position={[t.x, t.h, -t.y]} />
      ))}
    </>
  )
})

const PREVIEW_MAT = new MeshBasicMaterial({ color: '#f97316', depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 })
const REMOVE_MAT = new MeshBasicMaterial({ color: '#ef4444', depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 })
const GHOST_MAT = new MeshBasicMaterial({ color: '#f97316', depthTest: false, depthWrite: false, transparent: true, opacity: 0.55 })

/** 확인 창에 올린 자리: 주황 윤곽(철거는 빨강)과 지을 것의 반투명 모양 */
const Preview = memo(function Preview({ world, width }: { world: World; width: number }) {
  const plan = usePlay((s) => s.confirm)
  const shape = useMemo(() => {
    if (!plan) return null
    const m = plan.mark
    if (m.type === 'barricade') {
      const [x1, y1, x2, y2] = m.ends
      return { geometry: buildRibbon([[{ x: x1, y: y1 }, { x: x2, y: y2 }]], Math.max(6, width * 2.2), LIFT + 1), remove: m.remove, ghost: null }
    }
    const segs: Array<[Vec2, Vec2]> = []
    let h = 0
    let at: { x: number; y: number } | null = null
    if (m.type === 'store') {
      const st = world.stores[m.store]
      if (st.building) ringSegs(st.building.ring, segs)
      else ringSegs([st.x - 8, st.y - 8, st.x + 8, st.y - 8, st.x + 8, st.y + 8, st.x - 8, st.y + 8], segs)
      h = st.building?.height ?? 0
    } else {
      const b = world.buildings[m.building]
      if (m.ring) ringSegs(m.ring, segs)
      else ringSegs([b.x - 6, b.y - 6, b.x + 6, b.y - 6, b.x + 6, b.y + 6, b.x - 6, b.y + 6], segs)
      h = b.height
      at = { x: b.x, y: b.y }
    }
    const geometry = buildRibbon(segs, Math.max(3, width * 1.8), LIFT + 1, undefined, (x, y, hint) => heightAt(x, y, hint) + h)
    const ghost = at && m.type !== 'store' ? { kind: m.type, x: at.x, y: at.y, h: heightAt(at.x, at.y) + h } : null
    return { geometry, remove: false, ghost }
  }, [plan, world, width])
  useEffect(() => () => shape?.geometry.dispose(), [shape])
  if (!shape) return null
  return (
    <>
      <mesh geometry={shape.geometry} material={shape.remove ? REMOVE_MAT : PREVIEW_MAT} renderOrder={15} frustumCulled={false} />
      {shape.ghost && (
        <mesh geometry={shape.ghost.kind === 'tower' ? TOWER_GEO : BARRACKS_GEO} material={GHOST_MAT} renderOrder={16} position={[shape.ghost.x, shape.ghost.h, -shape.ghost.y]} />
      )}
    </>
  )
})

const TOWER_GEO = (() => {
  const g = new CylinderGeometry(2.5, 3.5, 14, 8)
  g.translate(0, 7, 0)
  return g
})()
const BARRACKS_GEO = (() => {
  const g = new BoxGeometry(10, 5, 10)
  g.translate(0, 2.5, 0)
  return g
})()
const TOWER_MAT = new MeshLambertMaterial({ color: PLAY_COLORS.tower })
const BARRACKS_MAT = new MeshLambertMaterial({ color: PLAY_COLORS.barracks })

/** 몬스터·병력·캐릭터 (매 프레임) */
const Units = memo(function Units({ world, rig }: { world: World; rig: CameraRig }) {
  const dpr = useThree((s) => s.gl.getPixelRatio())
  const meshes = useMemo(() => {
    const body = bodyGeometry()
    const make = (color: string, cap: number) => {
      const m = new InstancedMesh(body, new MeshLambertMaterial({ color, transparent: true, opacity: 1 }), cap)
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.frustumCulled = false
      m.renderOrder = 20
      m.count = 0
      return m
    }
    const g = new BufferGeometry()
    const pos = new BufferAttribute(new Float32Array(MONSTER_CAP * 3), 3)
    pos.setUsage(DynamicDrawUsage)
    g.setAttribute('position', pos)
    g.setDrawRange(0, 0)
    const dots = new Points(g, new PointsMaterial({ color: PLAY_COLORS.monster, size: 4 * dpr, sizeAttenuation: false, depthTest: false, transparent: true }))
    dots.frustumCulled = false
    dots.renderOrder = 21
    return { monsters: make(PLAY_COLORS.monster, MONSTER_CAP), troops: make(PLAY_COLORS.troop, TROOP_CAP), player: make(PLAY_COLORS.player, 2), dots, body }
  }, [dpr])
  useEffect(
    () => () => {
      meshes.body.dispose()
      meshes.dots.geometry.dispose()
    },
    [meshes],
  )

  const cur = { x: 0, y: 0 }
  useFrame((_, delta) => {
    const alpha = usePlay.getState().frame(delta)
    const game = usePlay.getState().game
    if (!game) return
    const { state } = game
    const far = rig.distance > DOT_DISTANCE_M

    /** 틱 사이 보간한 위치 */
    const place = (obj: object, pos: { e: number; o: number }) => {
      posXY(world, pos.e, pos.o, cur)
      const prev = prevXY.get(obj)
      const x = prev ? prev.x + (cur.x - prev.x) * alpha : cur.x
      const y = prev ? prev.y + (cur.y - prev.y) * alpha : cur.y
      const dx = prev ? cur.x - prev.x : 0
      const dy = prev ? cur.y - prev.y : 0
      return { x, y, dx, dy }
    }
    const write = (mesh: InstancedMesh, n: number, x: number, y: number, dx: number, dy: number, scale: number) => {
      const len = Math.sqrt(dx * dx + dy * dy)
      const c = (len > 1e-6 ? dx / len : 1) * scale
      const s = (len > 1e-6 ? dy / len : 0) * scale
      const a = mesh.instanceMatrix.array as Float32Array
      const o = n * 16
      a[o] = c
      a[o + 1] = 0
      a[o + 2] = -s
      a[o + 3] = 0
      a[o + 4] = 0
      a[o + 5] = scale
      a[o + 6] = 0
      a[o + 7] = 0
      a[o + 8] = s
      a[o + 9] = 0
      a[o + 10] = c
      a[o + 11] = 0
      a[o + 12] = x
      a[o + 13] = heightAt(x, y)
      a[o + 14] = -y
      a[o + 15] = 1
    }

    // 몬스터: 가까이는 모델, 멀리는 점
    const mons = state.monsters
    const n = Math.min(mons.length, MONSTER_CAP)
    if (far) {
      const arr = (meshes.dots.geometry.attributes.position as BufferAttribute).array as Float32Array
      for (let i = 0; i < n; i++) {
        const p = place(mons[i], mons[i].pos)
        arr[i * 3] = p.x
        arr[i * 3 + 1] = heightAt(p.x, p.y) + 2
        arr[i * 3 + 2] = -p.y
      }
      meshes.dots.geometry.setDrawRange(0, n)
      meshes.dots.geometry.attributes.position.needsUpdate = true
      meshes.monsters.count = 0
    } else {
      for (let i = 0; i < n; i++) {
        const p = place(mons[i], mons[i].pos)
        write(meshes.monsters, i, p.x, p.y, p.dx, p.dy, 1.6)
      }
      meshes.monsters.count = n
      meshes.monsters.instanceMatrix.needsUpdate = true
      meshes.dots.geometry.setDrawRange(0, 0)
    }

    const troops = state.troops
    const tn = Math.min(troops.length, TROOP_CAP)
    for (let i = 0; i < tn; i++) {
      const p = place(troops[i], troops[i].pos)
      write(meshes.troops, i, p.x, p.y, p.dx, p.dy, far ? 5 : 1.4)
    }
    meshes.troops.count = tn
    meshes.troops.instanceMatrix.needsUpdate = true

    // 캐릭터: 크게, 카메라가 따라간다
    const me = state.players[0]
    if (me.alive) {
      const p = place(me, me.pos)
      write(meshes.player, 0, p.x, p.y, p.dx, p.dy, far ? 10 : 2.6)
      meshes.player.count = 1
      followTarget.set(p.x, heightAt(p.x, p.y), -p.y)
    } else meshes.player.count = 0
    meshes.player.instanceMatrix.needsUpdate = true
  })

  return (
    <>
      <primitive object={meshes.monsters} />
      <primitive object={meshes.troops} />
      <primitive object={meshes.player} />
      <primitive object={meshes.dots} />
    </>
  )
})

/** 게임 중일 때만 */
export const PlayLayer = memo(function PlayLayer({ rig }: { rig: CameraRig }) {
  const status = useGame((s) => s.status)
  const world = usePlay((s) => s.world)
  const [width, setWidth] = useState(() => widthFor(rig.distance))
  useFrame(() => {
    const w = widthFor(rig.distance)
    if (w !== width) setWidth(w)
  })
  // 게임을 나가면 카메라는 다시 맵 중심을 따라간다
  useEffect(() => {
    if (status !== 'play') followTarget.set(0, 0, 0)
  }, [status])
  if (status !== 'play' || !world) return null
  return (
    <>
      <Structures world={world} width={width} />
      <Preview world={world} width={width} />
      <Units world={world} rig={rig} />
    </>
  )
})
