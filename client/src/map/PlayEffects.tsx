import { memo, useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber/native'
import { BoxGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, OctahedronGeometry, Quaternion, Vector3 } from 'three'
import type { FxEvent, World } from '@udongdi/shared/sim'
import { heightAt } from './terrain'

/**
 * 공격 연출: 엔진이 남긴 공격 기록(game.fx)을 읽어
 *  - 몬스터·작업자는 그쪽으로 덮치는/두드리는 동작 (attackAnim, PlayLayer의 Units가 위치에 더한다)
 *  - 병사 총알(노란 선), 타워 탄(파란 구슬), 보스 탄(큰 보라 구슬)이 날아가고
 *  - 닿은 곳에 터짐(몬스터 공격은 주황, 총·타워는 하양·하늘, 보스는 보라, 수리는 노란 불꽃)
 * 화면에만 있고 판 계산과 상관없다.
 */

/** 공격 동작: 시작 시각과 목표 쪽 단위 방향 */
export interface AttackAnim {
  t0: number
  dx: number
  dy: number
  kind: FxEvent['kind']
}
export const attackAnim = new WeakMap<object, AttackAnim>()
/** 서 있을 때 바라보는 쪽 (마지막으로 걷거나 공격한 쪽) */
export const facing = new WeakMap<object, { x: number; y: number }>()

/** 동작 길이 (초) */
export const LUNGE_S = 0.32

export type Shot = 'bullet' | 'orb' | 'bossOrb' | 'pellet' | 'zap' | 'rocket'
export type Burst = 'hit' | 'spark' | 'blue' | 'boom' | 'muzzle'

interface Flying {
  shot: Shot
  t0: number
  dur: number
  ax: number
  ay: number
  az: number
  bx: number
  by: number
  bz: number
  then: Burst
}
interface Bursting {
  burst: Burst
  t0: number
  dur: number
  x: number
  y: number
  z: number
  size: number
}

const FLY_CAP = 300
const BURST_CAP = 400
const flying: Flying[] = []
const bursts: Bursting[] = []

function addBurst(burst: Burst, t0: number, x: number, y: number, z: number, size: number, dur: number) {
  if (bursts.length >= BURST_CAP) bursts.shift()
  bursts.push({ burst, t0, x, y, z, size, dur })
}

/** 건물 자리 → 높이 (타워 꼭대기에서 쏘려고) */
const towerTop = new WeakMap<World, Map<string, number>>()
function topOf(world: World, x: number, y: number) {
  let m = towerTop.get(world)
  if (!m) {
    m = new Map()
    for (const b of world.buildings) m.set(`${b.x},${b.y}`, b.height)
    towerTop.set(world, m)
  }
  return heightAt(x, y) + (m.get(`${x},${y}`) ?? 0) + 15
}

/** 엔진 기록을 연출로 바꾼다 (틱을 돌린 직후 부른다) */
export function takeFx(events: FxEvent[], world: World, time: number) {
  for (const e of events) {
    const ddx = e.bx - e.ax
    const ddy = e.by - e.ay
    const len = Math.sqrt(ddx * ddx + ddy * ddy) || 1
    const ux = ddx / len
    const uy = ddy / len
    if (e.who) {
      if (e.kind !== 'tower') facing.set(e.who, { x: ux, y: uy })
      attackAnim.set(e.who, { t0: time, dx: ux, dy: uy, kind: e.kind })
    }
    const gb = heightAt(e.bx, e.by)
    switch (e.kind) {
      case 'melee':
        addBurst('hit', time + 0.12, e.bx - ux * 0.8, e.by - uy * 0.8, gb + 1.8, 1.4, 0.25)
        break
      case 'repair':
        addBurst('spark', time, e.bx - ux * 1.5, e.by - uy * 1.5, gb + 1.5, 0.9, 0.3)
        break
      case 'troop': {
        const ga = heightAt(e.ax, e.ay)
        // 총구: 병사 앞 1m, 키 1.8 높이
        const mx = e.ax + ux * 1.4
        const my = e.ay + uy * 1.4
        addBurst('muzzle', time, mx, my, ga + 1.8, 0.8, 0.08)
        if (flying.length < FLY_CAP)
          flying.push({ shot: 'bullet', t0: time, dur: Math.min(0.25, len / 120), ax: mx, ay: my, az: ga + 1.8, bx: e.bx, by: e.by, bz: gb + 1.8, then: 'blue' })
        break
      }
      case 'tower':
        if (flying.length < FLY_CAP)
          flying.push({ shot: 'orb', t0: time, dur: Math.min(0.45, len / 90), ax: e.ax, ay: e.ay, az: topOf(world, e.ax, e.ay), bx: e.bx, by: e.by, bz: gb + 2, then: 'blue' })
        break
      case 'boss': {
        const ga = heightAt(e.ax, e.ay)
        if (flying.length < FLY_CAP)
          flying.push({ shot: 'bossOrb', t0: time, dur: Math.min(0.9, len / 45), ax: e.ax + ux * 4, ay: e.ay + uy * 4, az: ga + 9, bx: e.bx, by: e.by, bz: gb + 2, then: 'boom' })
        break
      }
    }
  }
  events.length = 0
}

/** 슈팅 모드 등에서 직접: 탄 하나 (월드 높이 az, bz). 닿으면 then이 터진다 (크기 size) */
export function fxShot(shot: Shot, time: number, dur: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, then: Burst) {
  if (flying.length < FLY_CAP) flying.push({ shot, t0: time, dur, ax, ay, az, bx, by, bz, then })
}

/** 슈팅 모드 등에서 직접: 터짐 하나 */
export function fxBurst(burst: Burst, time: number, x: number, y: number, z: number, size: number, dur: number) {
  addBurst(burst, time, x, y, z, size, dur)
}

/** 판을 새로 시작하면 남은 연출을 비운다 */
export function clearFx() {
  flying.length = 0
  bursts.length = 0
}

const SHOT_SIZE: Record<Shot, number> = { bullet: 1, orb: 1.1, bossOrb: 2.6, pellet: 0.5, zap: 1, rocket: 0.6 }
const BURST_COLOR: Record<Burst, string> = { hit: '#fb923c', spark: '#fde047', blue: '#e0f2fe', boom: '#c084fc', muzzle: '#fef08a' }

const mat = (color: string, opacity = 0.95) => new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })

export const PlayEffects = memo(function PlayEffects() {
  const meshes = useMemo(() => {
    const bulletGeo = new BoxGeometry(1.6, 0.18, 0.18)
    const orbGeo = new OctahedronGeometry(1, 1)
    const make = (geo: BoxGeometry | OctahedronGeometry, color: string, cap: number, opacity?: number): InstancedMesh => {
      const m = new InstancedMesh(geo, mat(color, opacity), cap)
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      m.frustumCulled = false
      m.renderOrder = 22
      m.count = 0
      return m
    }
    const shots: Record<Shot, InstancedMesh> = {
      bullet: make(bulletGeo, '#fde047', FLY_CAP),
      orb: make(orbGeo, '#38bdf8', FLY_CAP),
      bossOrb: make(orbGeo, '#a855f7', 32),
      pellet: make(bulletGeo, '#fef08a', FLY_CAP),
      zap: make(bulletGeo, '#67e8f9', FLY_CAP),
      rocket: make(orbGeo, '#f472b6', 64),
    }
    const burstMeshes = Object.fromEntries(
      (Object.keys(BURST_COLOR) as Burst[]).map((b) => [b, make(orbGeo, BURST_COLOR[b], BURST_CAP, 0.8)]),
    ) as Record<Burst, InstancedMesh>
    return { shots, bursts: burstMeshes, geos: [bulletGeo, orbGeo] }
  }, [])
  useEffect(
    () => () => {
      meshes.geos.forEach((g) => g.dispose())
      clearFx()
    },
    [meshes],
  )

  const tmp = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), s: new Vector3(), dir: new Vector3(), x: new Vector3(1, 0, 0) }), [])

  useFrame(({ clock }) => {
    const time = clock.elapsedTime
    const counts: Record<string, number> = {}
    const put = (mesh: InstancedMesh, key: string) => {
      const n = counts[key] ?? 0
      if (n >= mesh.instanceMatrix.count) return
      mesh.setMatrixAt(n, tmp.m)
      counts[key] = n + 1
    }

    // 날아가는 탄
    for (let i = flying.length - 1; i >= 0; i--) {
      const f = flying[i]
      const k = (time - f.t0) / f.dur
      if (k >= 1) {
        addBurst(f.then, time, f.bx, f.by, f.bz, f.shot === 'bossOrb' ? 5 : f.shot === 'orb' ? 1.8 : 1, f.shot === 'bossOrb' ? 0.5 : 0.22)
        flying.splice(i, 1)
        continue
      }
      if (k < 0) continue
      // 구슬은 살짝 포물선
      const arc = f.shot === 'bullet' || f.shot === 'pellet' || f.shot === 'zap' ? 0 : Math.sin(Math.PI * k) * (f.shot === 'bossOrb' ? 6 : f.shot === 'rocket' ? 5 : 3)
      tmp.p.set(f.ax + (f.bx - f.ax) * k, f.az + (f.bz - f.az) * k + arc, -(f.ay + (f.by - f.ay) * k))
      tmp.dir.set(f.bx - f.ax, f.bz - f.az, -(f.by - f.ay)).normalize()
      tmp.q.setFromUnitVectors(tmp.x, tmp.dir)
      const sz = SHOT_SIZE[f.shot] * (f.shot === 'bullet' || f.shot === 'pellet' || f.shot === 'zap' ? 1 : 1 + Math.sin(time * 30) * 0.12)
      tmp.s.set(sz, sz, sz)
      tmp.m.compose(tmp.p, tmp.q, tmp.s)
      put(meshes.shots[f.shot], f.shot)
    }

    // 터짐: 커졌다가 사라진다
    tmp.q.identity()
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i]
      const k = (time - b.t0) / b.dur
      if (k >= 1) {
        bursts.splice(i, 1)
        continue
      }
      if (k < 0) continue
      const sz = b.size * Math.sin(Math.PI * Math.min(1, k * 1.4)) * (0.6 + k)
      tmp.p.set(b.x, b.z, -b.y)
      tmp.s.set(sz, sz, sz)
      tmp.m.compose(tmp.p, tmp.q, tmp.s)
      put(meshes.bursts[b.burst], `b${b.burst}`)
    }

    for (const [key, mesh] of Object.entries(meshes.shots)) {
      mesh.count = counts[key] ?? 0
      mesh.instanceMatrix.needsUpdate = true
    }
    for (const [key, mesh] of Object.entries(meshes.bursts)) {
      mesh.count = counts[`b${key}`] ?? 0
      mesh.instanceMatrix.needsUpdate = true
    }
  })

  return (
    <>
      {Object.entries(meshes.shots).map(([k, m]) => (
        <primitive key={k} object={m} />
      ))}
      {Object.entries(meshes.bursts).map(([k, m]) => (
        <primitive key={`b${k}`} object={m} />
      ))}
    </>
  )
})
