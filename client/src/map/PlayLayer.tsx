import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber/native'
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  type Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Points,
  PointsMaterial,
  Shape,
  ShapeGeometry,
  RingGeometry,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { StoreKind, Vec2 } from '@udongdi/shared/types'
import type { World } from '@udongdi/shared/sim'
import { useGame } from '../store/game'
import { placingEnds, prevXY, storeRing, troopGroup, usePlay, type MenuMark } from '../store/play'
import { inBuildRange } from '@udongdi/shared/sim'
import { buildingRing } from './buildingOutline'
import { buildRibbon } from './RoadMesh'
import { heightAt } from './terrain'
import { followTarget, type CameraRig } from './cameraRig'
import {
  barracksGeometry,
  barricadePostGeometry,
  barricadeUnitGeometry,
  bossGeometry,
  heroGeometry,
  markerGeometry,
  monsterGeometry,
  ruinGeometry,
  towerGeometry,
  troopGeometry,
  workerGeometry,
  type MarkerKind,
  type MarkerState,
} from './models'
import { attackAnim, facing, LUNGE_S, PlayEffects, takeFx } from './PlayEffects'

/**
 * 게임 화면의 3D: 가게(색칠한 지붕 + 떠 있는 가게 모양 표시), 바리게이트(공사장 가림막), 타워·병영·무너진 자리,
 * 몬스터·보스·병사·작업자·캐릭터(models.ts), 탭한 곳 미리 보기.
 * 판 계산은 store/play가 틱마다 하고, 여기는 매 프레임 틱 사이를 보간해 그린다.
 */

/** 돈이 들어오는 가게 색 (지붕·표시). 점령하면 내 색(mine) */
export const STORE_PLAY_COLORS: Record<StoreKind, string> = { small: '#22c55e', mid: '#a855f7', big: '#f97316' }

export const PLAY_COLORS = {
  mine: '#2563eb',
  /** 무너져 회색이 된 내 옛 가게 */
  lost: '#9ca3af',
  barricade: '#facc15',
  monster: '#dc2626',
  troop: '#0ea5e9',
  worker: '#f59e0b',
  player: '#1d4ed8',
  ring: '#ffffff',
  tower: '#1e40af',
  barracks: '#0f766e',
  preview: '#f97316',
  remove: '#ef4444',
}

const MONSTER_CAP = 600
const TROOP_CAP = 200
const WORKER_CAP = 16
const BOSS_CAP = 8
/** 카메라가 이보다 멀면 몬스터를 빨간 점으로 */
const DOT_DISTANCE_M = 800
const LIFT = 1.5

function widthFor(distance: number) {
  if (distance < 400) return 3
  if (distance < 1000) return 6
  if (distance < 2500) return 12
  return 24
}

const overlay = (color: string, opacity = 0.95) => new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity })
const MATS = {
  ring: overlay(PLAY_COLORS.ring),
  barricade: overlay(PLAY_COLORS.barricade),
  mineLine: overlay(PLAY_COLORS.mine),
  preview: overlay(PLAY_COLORS.preview),
  remove: overlay(PLAY_COLORS.remove),
  ghost: overlay(PLAY_COLORS.preview, 0.55),
  hint: overlay('#22c55e', 0.9),
}
const ROOF_MATS: Record<StoreKind | 'mine' | 'lost', MeshBasicMaterial> = {
  small: overlay(STORE_PLAY_COLORS.small, 0.8),
  mid: overlay(STORE_PLAY_COLORS.mid, 0.8),
  big: overlay(STORE_PLAY_COLORS.big, 0.8),
  mine: overlay(PLAY_COLORS.mine, 0.85),
  lost: overlay(PLAY_COLORS.lost, 0.85),
}
/** 꼭짓점 색으로 칠한 모델 재질. 저녁 판에서도 잘 보이게 조금 스스로 밝힌다 */
const modelMat = (glow = '#3a3a3a') => new MeshLambertMaterial({ vertexColors: true, emissive: new Color(glow) })
const MODEL_MAT = modelMat()
const MARKER_MAT = modelMat('#6b6b6b')
/** 가게 표시 모델 (종류·상태마다 한 번만 만든다) */
const markerCache = new Map<string, BufferGeometry>()
function markerGeo(kind: MarkerKind, state: MarkerState) {
  const key = `${kind}:${state}`
  let g = markerCache.get(key)
  if (!g) markerCache.set(key, (g = markerGeometry(kind, state)))
  return g
}
/** 가게 종류별 표시 크기 */
const MARKER_SIZE: Record<MarkerKind, number> = { small: 0.9, mid: 1.05, big: 1.2, base: 1.45 }

const TOWER_GEO = towerGeometry()
const BARRACKS_GEO = barracksGeometry()
/** 무너진 타워·병영 자리 (다시 못 짓는다) */
const RUIN_GEO = ruinGeometry()
const BAR_UNIT_GEO = barricadeUnitGeometry()
const BAR_POST_GEO = barricadePostGeometry()
/** 이 선 굵기(멀리 본 카메라)부터는 바리게이트를 3D 대신 노란 띠로 */
const BAR_FLAT_WIDTH = 6
const BAR_CAP = 64

/** 무너진 자리에서 타오르는 불 (기획서: 곳곳에 불타는 오브젝트) */
const FIRE_GEO = (() => {
  const g = new ConeGeometry(3, 8, 7)
  g.translate(0, 5, 0)
  return g
})()
const FIRE_MAT = new MeshBasicMaterial({ color: '#f97316', transparent: true, opacity: 0.85 })

/** 불: 흔들리며 타오른다 (같은 재질을 같이 쓰니 한 번만 흔든다) */
function Fire({ x, y, h }: { x: number; y: number; h: number }) {
  const ref = useRef<Mesh>(null)
  const seed = useMemo(() => (x * 13.1 + y * 7.7) % 6.28, [x, y])
  useFrame(({ clock }) => {
    const m = ref.current
    if (!m) return
    const t = clock.elapsedTime * 9 + seed
    m.scale.set(1 + Math.sin(t) * 0.08, 0.85 + Math.sin(t * 1.7) * 0.2 + Math.sin(t * 0.6) * 0.1, 1 + Math.cos(t) * 0.08)
  })
  return <mesh ref={ref} geometry={FIRE_GEO} material={FIRE_MAT} position={[x, h + 1.5, -y]} renderOrder={14} />
}
/** 병력이 모이는 곳 깃대 */
const RALLY_GEO = (() => {
  const pole = new CylinderGeometry(0.5, 0.5, 9, 6)
  pole.translate(0, 4.5, 0)
  const flag = new BoxGeometry(4, 2.5, 0.3)
  flag.translate(2, 7.7, 0)
  return mergeGeometries([pole.toNonIndexed(), flag.toNonIndexed()])!
})()
const RALLY_MAT = new MeshLambertMaterial({ color: '#14b8a6', emissive: new Color('#0f3d3a') })

function ringSegs(ring: number[], out: Array<[Vec2, Vec2]> = []) {
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) out.push([{ x: ring[j], y: ring[j + 1] }, { x: ring[i], y: ring[i + 1] }])
  return out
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

/** 건물 윤곽을 지붕 높이의 평평한 면으로 (로컬 x 동쪽·y 북쪽 → 월드 x, -z) */
function roofGeometry(ring: number[], top: number): BufferGeometry {
  const shape = new Shape()
  shape.moveTo(ring[0], ring[1])
  for (let i = 2; i < ring.length; i += 2) shape.lineTo(ring[i], ring[i + 1])
  const g = new ShapeGeometry(shape)
  g.rotateX(-Math.PI / 2)
  g.translate(0, top, 0)
  return g
}

function ringCenter(ring: number[]) {
  let x = 0
  let y = 0
  const n = ring.length / 2
  for (let i = 0; i < ring.length; i += 2) {
    x += ring[i]
    y += ring[i + 1]
  }
  return { x: x / n, y: y / n }
}

/** 가게 지붕 색칠 + 떠 있는 표시. 카메라가 멀수록 표시를 크게 */
const Stores = memo(function Stores({ world, width }: { world: World; width: number }) {
  const version = usePlay((s) => s.version)
  const roofs = useMemo(() => {
    const game = usePlay.getState().game
    if (!game) return []
    return world.stores.map((s, i) => {
      const ring = storeRing(world, i)
      const c = ringCenter(ring)
      const h = heightAt(c.x, c.y) + (s.building?.height ?? 0)
      const mine = game.state.stores[i].owner === 0
      const lost = !mine && game.state.stores[i].lost === 0
      return { geometry: roofGeometry(ring, h + 0.6), mat: ROOF_MATS[mine ? 'mine' : lost ? 'lost' : s.kind], top: h, c, kind: s.kind, mine, lost, ring }
    })
  }, [world, version])
  useEffect(() => () => roofs.forEach((r) => r.geometry.dispose()), [roofs])

  // 내 가게는 윤곽도 굵게
  const outline = useMemo(() => {
    const segs: Array<[Vec2, Vec2]> = []
    let top = 0
    for (const r of roofs)
      if (r.mine) {
        ringSegs(r.ring, segs)
        top = r.top
      }
    return segs.length > 0 ? buildRibbon(segs, width * 1.2, LIFT, undefined, (x, y, hint) => heightAt(x, y, hint) + top) : null
  }, [roofs, width])
  useEffect(() => () => outline?.dispose(), [outline])

  // 떠 있는 가게 표시: 천천히 돌고 오르내린다. 멀리서도 보이게 선 굵기 단계(width)에 맞춰 키운다
  const markerRefs = useRef<Array<Mesh | null>>([])
  const base = usePlay.getState().game?.state.players[0].base ?? -1
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    markerRefs.current.forEach((m, i) => {
      if (!m) return
      m.rotation.y = t * 0.9 + i
      m.position.y = (m.userData.y as number) + Math.sin(t * 2 + i) * 0.6
    })
  })
  const scaleK = 1.6 * (width / 3)

  return (
    <>
      {roofs.map((r, i) => (
        <mesh key={i} geometry={r.geometry} material={r.mat} renderOrder={10} frustumCulled={false} />
      ))}
      {outline && <mesh geometry={outline} material={MATS.mineLine} renderOrder={11} frustumCulled={false} />}
      {roofs.map((r, i) => {
        const kind: MarkerKind = i === base ? 'base' : r.kind
        const sc = scaleK * MARKER_SIZE[kind]
        const y = r.top + 2 + sc
        return (
          <mesh
            key={`m${i}`}
            ref={(m) => {
              markerRefs.current[i] = m
              if (m) m.userData.y = y
            }}
            geometry={markerGeo(kind, r.mine ? 'mine' : r.lost ? 'lost' : 'free')}
            material={MARKER_MAT}
            position={[r.c.x, y, -r.c.y]}
            scale={sc}
            renderOrder={18}
            frustumCulled={false}
          />
        )
      })}
    </>
  )
})

/** 바리게이트·타워·병영·맵 외곽 (구조물이 바뀔 때만 다시 만든다) */
const Structures = memo(function Structures({ world, width }: { world: World; width: number }) {
  const version = usePlay((s) => s.version)
  const ring = useMemo(() => buildRibbon(circleSegs(world.map.radiusM), width * 1.5, LIFT), [world, width])
  useEffect(() => () => ring.dispose(), [ring])
  const bars = useMemo(() => {
    const game = usePlay.getState().game
    if (!game) return null
    const segs: Array<[Vec2, Vec2]> = []
    for (const b of game.state.barricades) {
      if (!b.alive) continue
      segs.push([{ x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 }])
    }
    return segs.length > 0 && width >= BAR_FLAT_WIDTH ? buildRibbon(segs, Math.max(4, width * 1.6), LIFT + 0.5) : null
  }, [world, width, version])
  useEffect(() => () => bars?.dispose(), [bars])

  // 가까이서는 공사장 가림막(길이만큼 늘린 판 + 양 끝 기둥). 레벨이 오를수록 조금 높다
  const fences = useMemo(() => {
    const panels = new InstancedMesh(BAR_UNIT_GEO, MODEL_MAT, BAR_CAP)
    const posts = new InstancedMesh(BAR_POST_GEO, MODEL_MAT, BAR_CAP * 2)
    panels.frustumCulled = posts.frustumCulled = false
    const game = usePlay.getState().game
    let n = 0
    let pn = 0
    const m = new Matrix4()
    const r = new Matrix4()
    if (game && width < BAR_FLAT_WIDTH)
      for (const b of game.state.barricades) {
        if (!b.alive || n >= BAR_CAP) continue
        const dx = b.x2 - b.x1
        const dy = b.y2 - b.y1
        const len = Math.sqrt(dx * dx + dy * dy)
        const cx = (b.x1 + b.x2) / 2
        const cy = (b.y1 + b.y2) / 2
        const hy = 1 + (b.level - 1) * 0.12
        // 지도 y(북)는 월드 -z라 회전은 +각도
        const angle = Math.atan2(dy, dx)
        r.makeRotationY(angle)
        m.makeScale(len, hy, 1).premultiply(r).setPosition(cx, heightAt(cx, cy), -cy)
        panels.setMatrixAt(n++, m)
        for (const [x, y] of [
          [b.x1, b.y1],
          [b.x2, b.y2],
        ]) {
          m.makeScale(1, hy, 1).premultiply(r).setPosition(x, heightAt(x, y), -y)
          posts.setMatrixAt(pn++, m)
        }
      }
    panels.count = n
    posts.count = pn
    return { panels, posts }
  }, [world, width, version])
  useEffect(
    () => () => {
      fences.panels.dispose()
      fences.posts.dispose()
    },
    [fences],
  )

  // 타워·병영: 건물 가운데에 기둥(타워)과 상자(병영)
  const built = useMemo(() => {
    const game = usePlay.getState().game
    if (!game) return []
    const out: Array<{ i: number; kind: 1 | 2 | 3; x: number; y: number; h: number; rally: { x: number; y: number; h: number } | null }> = []
    game.state.buildings.forEach((b, i) => {
      if (b.kind === 0) return
      const w = world.buildings[i]
      let rally = null
      if (b.kind === 2 && b.owner === 0 && b.rally) rally = { x: b.rally.x, y: b.rally.y, h: heightAt(b.rally.x, b.rally.y) }
      out.push({ i, kind: b.kind, x: w.x, y: w.y, h: heightAt(w.x, w.y) + w.height, rally })
    })
    return out
  }, [world, version])

  return (
    <>
      <mesh geometry={ring} material={MATS.ring} renderOrder={9} frustumCulled={false} />
      {bars && <mesh geometry={bars} material={MATS.barricade} renderOrder={12} frustumCulled={false} />}
      <primitive object={fences.panels} />
      <primitive object={fences.posts} />
      {built.map((t) => (
        <mesh
          key={t.i}
          geometry={t.kind === 1 ? TOWER_GEO : t.kind === 2 ? BARRACKS_GEO : RUIN_GEO}
          material={MODEL_MAT}
          position={[t.x, t.h, -t.y]}
        />
      ))}
      {built.map((t) => t.kind === 3 && <Fire key={`f${t.i}`} x={t.x} y={t.y} h={t.h} />)}
    </>
  )
})

/**
 * 병력이 모이는 깃발: 늘 보이지 않고, 그 병영 메뉴를 열었거나 그 부대를 골라 갈 곳을 고를 때만.
 * 본진 무료 병력은 모이는 곳을 옮겼을 때만 깃발이 있다
 */
const RallyFlags = memo(function RallyFlags() {
  const version = usePlay((s) => s.version)
  const from = usePlay((s) => s.rallyFrom)
  const menuBuilding = usePlay((s) => (s.menu?.mark?.type === 'building' ? s.menu.mark.building : null))
  const flags = useMemo(() => {
    const game = usePlay.getState().game
    if (!game) return []
    const show = new Set<number>(from ?? [])
    if (menuBuilding !== null) show.add(menuBuilding)
    const out: Array<{ key: string; x: number; y: number }> = []
    for (const g of show) {
      const r = g < 0 ? game.state.players[0].baseRally : game.state.buildings[g]?.kind === 2 && game.state.buildings[g].owner === 0 ? game.state.buildings[g].rally : null
      if (r) out.push({ key: `${g}`, x: r.x, y: r.y })
    }
    return out
  }, [version, from, menuBuilding])
  return (
    <>
      {flags.map((f) => (
        <mesh key={f.key} geometry={RALLY_GEO} material={RALLY_MAT} position={[f.x, heightAt(f.x, f.y), -f.y]} />
      ))}
    </>
  )
})

/** 메뉴를 연 자리: 주황 윤곽(철거는 빨강) */
const Preview = memo(function Preview({ world, width }: { world: World; width: number }) {
  const menuMark = usePlay((s) => s.menu?.mark ?? null)
  const placing = usePlay((s) => s.placing)
  // 바리게이트를 놓는 중이면 그 선을 보여 준다
  // 탭으로 그리는 중이면 찍은 시작점에 작은 표시
  const start = placing?.start
  const mark: MenuMark | null =
    menuMark ??
    (start
      ? { type: 'barricade', ends: [start.x - 1.5, start.y, start.x + 1.5, start.y], remove: false }
      : placing?.ready
        ? { type: 'barricade', ends: placingEnds(placing), remove: false }
        : null)
  // 가게 메뉴는 0.2초마다 새로 만들어지니, 같은 자리면 다시 그리지 않는다
  const key = mark ? JSON.stringify(mark) : ''
  const shape = useMemo(() => {
    if (!mark) return null
    const m: MenuMark = mark
    if (m.type === 'barricade') {
      const [x1, y1, x2, y2] = m.ends
      return { geometry: buildRibbon([[{ x: x1, y: y1 }, { x: x2, y: y2 }]], Math.max(6, width * 2.2), LIFT + 1), remove: m.remove }
    }
    let ring: number[]
    let h: number
    if (m.type === 'store') {
      ring = storeRing(world, m.store)
      h = world.stores[m.store].building?.height ?? 0
    } else {
      const b = world.buildings[m.building]
      ring = m.ring ?? [b.x - 6, b.y - 6, b.x + 6, b.y - 6, b.x + 6, b.y + 6, b.x - 6, b.y + 6]
      h = b.height
    }
    return { geometry: buildRibbon(ringSegs(ring), Math.max(3, width * 1.8), LIFT + 1, undefined, (x, y, hint) => heightAt(x, y, hint) + h), remove: false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, world, width])
  useEffect(() => () => shape?.geometry.dispose(), [shape])
  if (!shape) return null
  return <mesh geometry={shape.geometry} material={shape.remove ? MATS.remove : MATS.preview} renderOrder={15} frustumCulled={false} />
})

/** 고른 병사 발밑 고리 (바닥에 눕힌 링, 반지름 1) */
const PICK_RING_GEO = (() => {
  const g = new RingGeometry(0.75, 1, 20)
  g.rotateX(-Math.PI / 2)
  return g
})()

/** 건물 번호 → 윤곽 (지도 타일에서 찾은 것, 없으면 가운데 네모) */
const ringCache = new WeakMap<World, Map<number, number[]>>()
function ringOf(world: World, i: number): number[] {
  let m = ringCache.get(world)
  if (!m) ringCache.set(world, (m = new Map()))
  let r = m.get(i)
  if (!r) {
    const b = world.buildings[i]
    const found = b.ring ?? buildingRing(b.x, b.y)
    r = found ?? [b.x - 6, b.y - 6, b.x + 6, b.y - 6, b.x + 6, b.y + 6, b.x - 6, b.y + 6]
    // 타일을 아직 못 받아 네모로 그렸으면 다음에 다시 찾는다
    if (found) m.set(i, r)
  }
  return r
}

/** 편집 모드에서 타워·병영 도구를 고르면: 캐릭터 20m 안이라 지금 지을 수 있는 빈 건물에 초록 테두리 */
const BuildHints = memo(function BuildHints({ world, width }: { world: World; width: number }) {
  const on = usePlay((s) => s.mode === 'edit' && s.tool !== null)
  const [ids, setIds] = useState('')
  const last = useRef(0)
  useFrame(({ clock }) => {
    if (!on || clock.elapsedTime - last.current < 0.3) return
    last.current = clock.elapsedTime
    const game = usePlay.getState().game
    if (!game) return
    const p = game.state.players[0]
    const out: number[] = []
    game.state.buildings.forEach((b, i) => {
      if (b.kind === 0 && inBuildRange(world, p, i)) out.push(i)
    })
    const key = out.join(',')
    if (key !== ids) setIds(key)
  })
  const geo = useMemo(() => {
    if (!on || !ids) return null
    // 땅 높이에 그린다 (건물마다 높이가 달라서. 위에 겹쳐 그려 건물에 가려지지 않는다)
    const segs: Array<[Vec2, Vec2]> = []
    for (const s of ids.split(',')) ringSegs(ringOf(world, Number(s)), segs)
    return buildRibbon(segs, Math.max(2.5, width * 1.4), LIFT + 1)
  }, [on, ids, world, width])
  useEffect(() => () => geo?.dispose(), [geo])
  if (!geo) return null
  return <mesh geometry={geo} material={MATS.hint} renderOrder={14} frustumCulled={false} />
})

/** 몬스터·병력·캐릭터 (매 프레임) */
const Units = memo(function Units({ world, rig }: { world: World; rig: CameraRig }) {
  const dpr = useThree((s) => s.gl.getPixelRatio())
  const meshes = useMemo(() => {
    const geos = { monster: monsterGeometry(), boss: bossGeometry(), troop: troopGeometry(), worker: workerGeometry(), hero: heroGeometry() }
    const make = (geo: BufferGeometry, cap: number) => {
      const m = new InstancedMesh(geo, MODEL_MAT, cap)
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
    return {
      monsters: make(geos.monster, MONSTER_CAP),
      bosses: make(geos.boss, BOSS_CAP),
      troops: make(geos.troop, TROOP_CAP),
      picked: (() => {
        // 고른 부대 발밑 초록 고리 (건물에 가려지지 않게 위에 그린다)
        const m = new InstancedMesh(PICK_RING_GEO, MATS.hint, TROOP_CAP)
        m.instanceMatrix.setUsage(DynamicDrawUsage)
        m.frustumCulled = false
        m.renderOrder = 19
        m.count = 0
        return m
      })(),
      workers: make(geos.worker, WORKER_CAP),
      player: make(geos.hero, 2),
      dots,
      geos,
    }
  }, [dpr])
  useEffect(
    () => () => {
      Object.values(meshes.geos).forEach((g) => g.dispose())
      meshes.dots.geometry.dispose()
    },
    [meshes],
  )

  const cur = useMemo(() => ({ x: 0, y: 0 }), [])
  useFrame(({ clock }, delta) => {
    const time = clock.elapsedTime
    const g0 = usePlay.getState().game
    // 공격 기록을 받기 시작 (틱을 돌리기 전에)
    if (g0 && !g0.fx) g0.fx = []
    const alpha = usePlay.getState().frame(delta)
    const game = usePlay.getState().game
    if (!game) return
    if (game.fx) takeFx(game.fx, game.world, time)
    const { state } = game
    const far = rig.distance > DOT_DISTANCE_M

    /** 틱 사이 보간한 위치 */
    const place = (obj: object, _unused: null, fx: number, fy: number) => {
      cur.x = fx
      cur.y = fy
      const prev = prevXY.get(obj)
      const x = prev ? prev.x + (cur.x - prev.x) * alpha : cur.x
      const y = prev ? prev.y + (cur.y - prev.y) * alpha : cur.y
      let dx = prev ? cur.x - prev.x : 0
      let dy = prev ? cur.y - prev.y : 0
      const moving = dx * dx + dy * dy > 1e-8
      // 서 있으면 마지막으로 걷거나 공격한 쪽을 본다
      if (moving) facing.set(obj, { x: dx, y: dy })
      const att = attackAnim.get(obj)
      let ox = 0
      let oy = 0
      let lift = 0
      if (att) {
        const k = (time - att.t0) / LUNGE_S
        if (k >= 1 || k < 0) attackAnim.delete(obj)
        else {
          const w = Math.sin(Math.PI * k)
          // 몬스터는 덮치고, 보스는 쏘며 움찔 물러나고, 병사는 반동, 작업자는 두드리며 들썩
          const amount = att.kind === 'melee' ? 1.1 : att.kind === 'boss' ? -1.5 : att.kind === 'troop' ? -0.3 : att.kind === 'repair' ? 0.35 : 0
          ox = att.dx * amount * w
          oy = att.dy * amount * w
          if (att.kind === 'repair') lift = w * 0.35
          if (att.kind === 'melee') lift = w * 0.4
        }
      }
      if (!moving) {
        const f = facing.get(obj)
        if (f) {
          dx = f.x
          dy = f.y
        }
      }
      return { x: x + ox, y: y + oy, dx, dy, moving, lift }
    }
    /** 걷는 중이면 통통 튀게 (번호마다 박자를 달리) */
    const write = (mesh: InstancedMesh, n: number, x: number, y: number, dx: number, dy: number, scale: number, moving = true, lift = 0) => {
      const len = Math.sqrt(dx * dx + dy * dy)
      const bob = (moving ? Math.abs(Math.sin(time * 10 + n * 1.7)) * 0.12 * scale : 0) + lift * scale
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
      a[o + 13] = heightAt(x, y) + bob
      a[o + 14] = -y
      a[o + 15] = 1
    }

    // 몬스터: 가까이는 모델, 멀리는 점
    const mons = state.monsters
    const n = Math.min(mons.length, MONSTER_CAP)
    if (far) {
      const arr = (meshes.dots.geometry.attributes.position as BufferAttribute).array as Float32Array
      for (let i = 0; i < n; i++) {
        const p = place(mons[i], null, mons[i].x, mons[i].y)
        arr[i * 3] = p.x
        arr[i * 3 + 1] = heightAt(p.x, p.y) + 2
        arr[i * 3 + 2] = -p.y
      }
      meshes.dots.geometry.setDrawRange(0, n)
      meshes.dots.geometry.attributes.position.needsUpdate = true
      meshes.monsters.count = 0
      meshes.bosses.count = 0
    } else {
      let mn = 0
      let bn = 0
      for (let i = 0; i < n; i++) {
        const p = place(mons[i], null, mons[i].x, mons[i].y)
        if (mons[i].boss > 0) {
          if (bn < BOSS_CAP) write(meshes.bosses, bn++, p.x, p.y, p.dx, p.dy, mons[i].boss >= 20 ? 5.5 : 4.2, p.moving, p.lift)
        } else write(meshes.monsters, mn++, p.x, p.y, p.dx, p.dy, 1.6, p.moving, p.lift)
      }
      meshes.monsters.count = mn
      meshes.bosses.count = bn
      meshes.monsters.instanceMatrix.needsUpdate = true
      meshes.bosses.instanceMatrix.needsUpdate = true
      meshes.dots.geometry.setDrawRange(0, 0)
    }

    const troops = state.troops
    const tn = Math.min(troops.length, TROOP_CAP)
    for (let i = 0; i < tn; i++) {
      const p = place(troops[i], null, troops[i].x, troops[i].y)
      // 티어가 높을수록 조금 크게
      write(meshes.troops, i, p.x, p.y, p.dx, p.dy, (far ? 5 : 1.4) * (1 + (troops[i].tier - 1) * 0.18), p.moving, p.lift)
    }
    meshes.troops.count = tn
    // 고른 부대 표시
    const from = usePlay.getState().rallyFrom
    let pn = 0
    if (from) {
      const pm = meshes.picked.instanceMatrix.array as Float32Array
      for (let i = 0; i < tn; i++) {
        const t = troops[i]
        if (t.owner !== 0 || !from.includes(troopGroup(t.home))) continue
        const p = place(t, null, t.x, t.y)
        const sc = far ? 4 : 1.6
        const o = pn * 16
        pm.fill(0, o, o + 16)
        pm[o] = sc
        pm[o + 5] = 1
        pm[o + 10] = sc
        pm[o + 12] = p.x
        pm[o + 13] = heightAt(p.x, p.y) + 0.3
        pm[o + 14] = -p.y
        pm[o + 15] = 1
        pn++
      }
    }
    meshes.picked.count = pn
    meshes.picked.instanceMatrix.needsUpdate = true
    meshes.troops.instanceMatrix.needsUpdate = true

    const workers = state.workers
    const wn = Math.min(workers.length, WORKER_CAP)
    for (let i = 0; i < wn; i++) {
      const p = place(workers[i], null, workers[i].x, workers[i].y)
      write(meshes.workers, i, p.x, p.y, p.dx, p.dy, far ? 5 : 1.2, p.moving, p.lift)
    }
    meshes.workers.count = wn
    meshes.workers.instanceMatrix.needsUpdate = true

    // 캐릭터: 크게, 카메라가 따라간다
    const me = state.players[0]
    if (me.alive) {
      // 캐릭터는 길 밖도 다닌다 (x, y가 실제 자리)
      const p = place(me, null, me.x, me.y)
      write(meshes.player, 0, p.x, p.y, p.dx, p.dy, far ? 10 : 2.6, p.moving)
      meshes.player.count = 1
      followTarget.set(p.x, heightAt(p.x, p.y), -p.y)
    } else meshes.player.count = 0
    meshes.player.instanceMatrix.needsUpdate = true
  })

  return (
    <>
      <primitive object={meshes.monsters} />
      <primitive object={meshes.bosses} />
      <primitive object={meshes.troops} />
      <primitive object={meshes.picked} />
      <primitive object={meshes.workers} />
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
      <Stores world={world} width={width} />
      <Structures world={world} width={width} />
      <Preview world={world} width={width} />
      <BuildHints world={world} width={width} />
      <RallyFlags />
      <Units world={world} rig={rig} />
      <PlayEffects />
    </>
  )
})
