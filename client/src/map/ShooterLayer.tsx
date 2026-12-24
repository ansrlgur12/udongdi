import { memo, useEffect, useMemo } from 'react'
import { useFrame, useThree } from '@react-three/fiber/native'
import { BufferAttribute, BufferGeometry as Geometry, Color, DynamicDrawUsage, Fog, InstancedMesh, DoubleSide, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, PerspectiveCamera, Vector3, type BufferGeometry } from 'three'
import { inWall } from '@udongdi/shared/sim'
import { useGame } from '../store/game'
import { shooterFx, useShooter, view } from '../store/shooter'
import { umbrellaBlades, type Mon, type MonType } from '../shooter/sim'
import { bossGeometry, gunnerGeometry, monsterGeometry, umbrellaGeometry } from './models'
import { fxBurst, fxShot, PlayEffects } from './PlayEffects'
import type { CameraRig } from './cameraRig'
import { heightAt } from './terrain'

/**
 * 슈팅 모드 3D: 주인공·몬스터·보스·우산·보스 탄, 총알·폭발 연출, 그리고 카메라.
 * 카메라: 3인칭은 어깨 뒤(벽에 닿으면 앞으로 당긴다), 1인칭은 눈높이.
 * 지도 카메라(FollowCamera)는 슈팅 모드 동안 쉬고, 타일을 받을 수 있게 rig.focus만 캐릭터에 맞춘다.
 */

const MON_CAP = 200
const BOSS_CAP = 4
const SHOT_CAP = 32
const UMB_CAP = 8

const MODEL_MAT = new MeshLambertMaterial({ vertexColors: true, emissive: new Color('#3a3a3a') })
const SHOT_MAT = new MeshBasicMaterial({ color: '#c026d3' })

/** 종류별 크기·색 (몸 모델에 곱한다) */
const LOOK: Record<MonType, { scale: number; color: Color }> = {
  walker: { scale: 0.85, color: new Color(1, 1, 1) },
  runner: { scale: 0.72, color: new Color(1, 0.95, 0.45) },
  tank: { scale: 1.35, color: new Color(0.55, 0.85, 0.55) },
  boss: { scale: 2.2, color: new Color(1, 1, 1) },
}

const SHOOT_FOV = 70
const MAP_FOV = 45

/** 바라보는 쪽에 맞춰 인스턴스 행렬을 쓴다 (모델 앞 = +x) */
function writeAt(mesh: InstancedMesh, n: number, x: number, y: number, z: number, fx: number, fy: number, scale: number) {
  const l = Math.sqrt(fx * fx + fy * fy) || 1
  const c = (fx / l) * scale
  const s = (fy / l) * scale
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
  a[o + 13] = z
  a[o + 14] = -y
  a[o + 15] = 1
}

function makeMesh(geo: BufferGeometry, cap: number, mat: MeshLambertMaterial | MeshBasicMaterial = MODEL_MAT) {
  const m = new InstancedMesh(geo, mat, cap)
  m.instanceMatrix.setUsage(DynamicDrawUsage)
  m.frustumCulled = false
  m.count = 0
  return m
}

export const ShooterLayer = memo(function ShooterLayer({ rig }: { rig: CameraRig }) {
  const status = useGame((s) => s.status)
  const ready = useShooter((s) => s.status === 'ready')
  if (status !== 'shoot' || !ready) return null
  return (
    <>
      <BarrierWalls />
      <ShooterActors />
      <ShooterCamera rig={rig} />
      <PlayEffects />
    </>
  )
})

const ShooterActors = memo(function ShooterActors() {
  const meshes = useMemo(() => {
    const geos = { mon: monsterGeometry(), boss: bossGeometry(), hero: gunnerGeometry(), umb: umbrellaGeometry(), shot: new OctahedronGeometry(0.6, 1) }
    const mons = makeMesh(geos.mon, MON_CAP)
    // 종류별 색 (처음 한 번 만들어 둔다)
    for (let i = 0; i < MON_CAP; i++) mons.setColorAt(i, LOOK.walker.color)
    return {
      geos,
      mons,
      bosses: makeMesh(geos.boss, BOSS_CAP),
      hero: makeMesh(geos.hero, 1),
      umbs: makeMesh(geos.umb, UMB_CAP),
      shots: makeMesh(geos.shot, SHOT_CAP, SHOT_MAT),
    }
  }, [])
  useEffect(() => () => Object.values(meshes.geos).forEach((g) => g.dispose()), [meshes])

  useFrame(({ clock }, delta) => {
    const st = useShooter.getState()
    st.frame(delta)
    const g = st.game
    if (!g) return
    const time = clock.elapsedTime
    const first = st.viewMode === 'first'
    const p = g.player

    // 주인공 (1인칭이면 숨긴다)
    if (first) meshes.hero.count = 0
    else {
      const bob = p.moving ? Math.abs(Math.sin(time * 11)) * 0.06 : 0
      writeAt(meshes.hero, 0, p.x, p.y, heightAt(p.x, p.y) + bob, -Math.sin(p.yaw), Math.cos(p.yaw), 1)
      meshes.hero.count = 1
    }
    meshes.hero.instanceMatrix.needsUpdate = true

    // 몬스터
    let mn = 0
    let bn = 0
    const mons = g.mons
    for (let i = 0; i < mons.length; i++) {
      const m: Mon = mons[i]
      if (m.hp <= 0) continue
      const look = LOOK[m.type]
      // 맞으면 잠깐 커지고, 휘두르면 앞으로 덮친다
      const flash = time - m.hitAt < 0.08 ? 1.12 : 1
      const sw = g.t - m.swingAt
      const lunge = sw >= 0 && sw < 0.3 ? Math.sin((Math.PI * sw) / 0.3) * 0.5 : 0
      const bob = Math.abs(Math.sin(time * 9 + m.id)) * 0.08
      const x = m.x + m.fx * lunge
      const y = m.y + m.fy * lunge
      const z = heightAt(m.x, m.y) + bob
      if (m.type === 'boss') {
        if (bn < BOSS_CAP) writeAt(meshes.bosses, bn++, x, y, z, m.fx, m.fy, look.scale * flash)
      } else if (mn < MON_CAP) {
        writeAt(meshes.mons, mn, x, y, z, m.fx, m.fy, look.scale * flash)
        meshes.mons.setColorAt(mn, look.color)
        mn++
      }
    }
    meshes.mons.count = mn
    meshes.bosses.count = bn
    meshes.mons.instanceMatrix.needsUpdate = true
    if (meshes.mons.instanceColor) meshes.mons.instanceColor.needsUpdate = true
    meshes.bosses.instanceMatrix.needsUpdate = true

    // 회전 우산
    const blades = umbrellaBlades(g)
    blades.forEach((b, k) => writeAt(meshes.umbs, k, b.x, b.y, heightAt(b.x, b.y), Math.cos(time * 4 + k), Math.sin(time * 4 + k), 1.2))
    meshes.umbs.count = Math.min(UMB_CAP, blades.length)
    meshes.umbs.instanceMatrix.needsUpdate = true

    // 보스 탄
    const sn = Math.min(SHOT_CAP, g.shots.length)
    for (let k = 0; k < sn; k++) {
      const s = g.shots[k]
      writeAt(meshes.shots, k, s.x, s.y, heightAt(s.x, s.y) + 1.4, 1, 0, 1 + Math.sin(time * 20) * 0.15)
    }
    meshes.shots.count = sn
    meshes.shots.instanceMatrix.needsUpdate = true

    // 연출 사건 → 탄·터짐
    const hz = (x: number, y: number) => heightAt(x, y)
    for (const e of shooterFx) {
      switch (e.kind) {
        case 'bullet':
        case 'pellet': {
          const len = Math.hypot(e.bx - e.ax, e.by - e.ay)
          const za = hz(e.ax, e.ay) + 1.3
          fxShot(e.kind, time, Math.max(0.04, Math.min(0.14, len / 260)), e.ax, e.ay, za, e.bx, e.by, hz(e.bx, e.by) + 1.2, e.kind === 'bullet' ? 'blue' : 'spark')
          if (e.kind === 'bullet') fxBurst('muzzle', time, e.ax + (e.bx - e.ax) * (0.9 / (len || 1)), e.ay + (e.by - e.ay) * (0.9 / (len || 1)), za, 0.35, 0.06)
          break
        }
        case 'zap':
          fxShot('zap', time, 0.06, e.ax, e.ay, hz(e.ax, e.ay) + 1.3, e.bx, e.by, hz(e.bx, e.by) + 1.2, 'blue')
          break
        case 'rocket':
          fxShot('rocket', time, e.dur, e.ax, e.ay, hz(e.ax, e.ay) + 1.5, e.bx, e.by, hz(e.bx, e.by) + 1, 'spark')
          break
        case 'boom':
          fxBurst('boom', time, e.x, e.y, hz(e.x, e.y) + 1, e.r, 0.45)
          break
        case 'hit':
          fxBurst('hit', time, e.x, e.y, hz(e.x, e.y) + 1.2, 0.6, 0.16)
          break
        case 'kill':
          fxBurst(e.boss ? 'boom' : 'hit', time, e.x, e.y, hz(e.x, e.y) + 1, e.boss ? 7 : 1.5, e.boss ? 0.8 : 0.3)
          break
      }
    }
    shooterFx.length = 0
  })

  return (
    <>
      <primitive object={meshes.hero} />
      <primitive object={meshes.mons} />
      <primitive object={meshes.bosses} />
      <primitive object={meshes.umbs} />
      <primitive object={meshes.shots} />
    </>
  )
})

/** 담 색: 기본 높이로 종류를 짐작한다 (서버 build-barriers의 BARRIER_HEIGHT) */
function barrierColor(h: number): [Color, Color] {
  if (h === 1.6) return [new Color('#5f7f68'), new Color('#94a3a0')] // 울타리
  if (h === 1.3) return [new Color('#3f6f34'), new Color('#5a8f45')] // 생울타리
  if (h === 2.2) return [new Color('#8f877a'), new Color('#a8a092')] // 옹벽
  if (h >= 3.5) return [new Color('#8a7f70'), new Color('#6f6557')] // 성벽
  return [new Color('#b9b0a2'), new Color('#d6cfc2')] // 담
}

/** 담·울타리·옹벽: 땅을 따라 4m마다 나눈 얇은 벽 (윗면은 밝게) */
const BarrierWalls = memo(function BarrierWalls() {
  const pieces = useShooter((s) => s.barriers)
  const geometry = useMemo(() => {
    if (pieces.length === 0) return null
    const pos: number[] = []
    const nor: number[] = []
    const col: number[] = []
    const T = 0.25
    const quad = (p: number[][], n: number[], c: Color) => {
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(p[k][0], p[k][1], p[k][2])
        nor.push(n[0], n[1], n[2])
        col.push(c.r, c.g, c.b)
      }
    }
    for (const b of pieces) {
      const [side, top] = barrierColor(b.h)
      const dx = b.bx - b.ax
      const dy = b.by - b.ay
      const len = Math.hypot(dx, dy)
      const nx = (-dy / len) * T
      const ny = (dx / len) * T
      const parts = Math.max(1, Math.ceil(len / 4))
      for (let k = 0; k < parts; k++) {
        const x0 = b.ax + (dx * k) / parts
        const y0 = b.ay + (dy * k) / parts
        const x1 = b.ax + (dx * (k + 1)) / parts
        const y1 = b.ay + (dy * (k + 1)) / parts
        const g0 = heightAt(x0, y0)
        const g1 = heightAt(x1, y1)
        const t0 = g0 + b.h
        const t1 = g1 + b.h
        // 월드 (x, 높이, -y)
        const L0 = [x0 + nx, -(y0 + ny)]
        const L1 = [x1 + nx, -(y1 + ny)]
        const R0 = [x0 - nx, -(y0 - ny)]
        const R1 = [x1 - nx, -(y1 - ny)]
        const n1 = [nx / T, 0, -ny / T]
        const n2 = [-nx / T, 0, ny / T]
        quad([[L0[0], g0 - 0.6, L0[1]], [L1[0], g1 - 0.6, L1[1]], [L1[0], t1, L1[1]], [L0[0], t0, L0[1]]], n1, side)
        quad([[R1[0], g1 - 0.6, R1[1]], [R0[0], g0 - 0.6, R0[1]], [R0[0], t0, R0[1]], [R1[0], t1, R1[1]]], n2, side)
        quad([[L0[0], t0, L0[1]], [L1[0], t1, L1[1]], [R1[0], t1, R1[1]], [R0[0], t0, R0[1]]], [0, 1, 0], top)
      }
    }
    const g = new Geometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3))
    return g
  }, [pieces])
  useEffect(() => () => geometry?.dispose(), [geometry])
  if (!geometry) return null
  return <mesh geometry={geometry} material={BARRIER_MAT} />
})

const BARRIER_MAT = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })

/** 어깨 뒤(3인칭) / 눈높이(1인칭) 카메라 */
const ShooterCamera = memo(function ShooterCamera({ rig }: { rig: CameraRig }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const scene = useThree((s) => s.scene)
  const tmp = useMemo(() => ({ pos: new Vector3(), look: new Vector3(), first: true }), [])

  // 슈팅 모드 동안만 넓은 시야·가까운 그리기
  useEffect(() => {
    const prev = { fov: camera.fov, near: camera.near, far: camera.far }
    camera.fov = SHOOT_FOV
    camera.near = 0.15
    camera.far = 2500
    camera.updateProjectionMatrix()
    return () => {
      camera.fov = prev.fov || MAP_FOV
      camera.near = prev.near
      camera.far = prev.far
      camera.updateProjectionMatrix()
    }
  }, [camera])

  useFrame((_, delta) => {
    const st = useShooter.getState()
    const g = st.game
    if (!g) return
    const p = g.player
    const ground = heightAt(p.x, p.y)
    // 지도 좌표 (x 동, y 북) 기준 앞·오른쪽
    const fx = -Math.sin(view.yaw)
    const fy = Math.cos(view.yaw)
    const rx = Math.cos(view.yaw)
    const ry = Math.sin(view.yaw)
    const cosP = Math.cos(view.pitch)
    const sinP = Math.sin(view.pitch)
    let cx: number
    let cy: number
    let cz: number
    if (st.viewMode === 'first') {
      cx = p.x
      cy = p.y
      cz = ground + 1.6
    } else {
      // 어깨 뒤: 뒤 4.6m, 오른쪽 0.8m, 위 2.3m. 벽이 가로막으면 캐릭터 쪽으로 당긴다
      const back = 4.6
      const pivotX = p.x + rx * 0.4
      const pivotY = p.y + ry * 0.4
      let reach = back
      for (let t = 0.5; t <= back; t += 0.3) {
        const x = pivotX - fx * t + rx * 0.4 * (t / back)
        const y = pivotY - fy * t + ry * 0.4 * (t / back)
        if (inWall(g.world, x, y)) {
          reach = Math.max(0.6, t - 0.4)
          break
        }
      }
      cx = pivotX - fx * reach * cosP + rx * 0.4 * (reach / back)
      cy = pivotY - fy * reach * cosP + ry * 0.4 * (reach / back)
      cz = ground + 1.9 + 0.5 * (reach / back) - sinP * reach
      cz = Math.max(cz, heightAt(cx, cy) + 0.5)
    }
    const k = st.viewMode === 'first' || tmp.first ? 1 : 1 - Math.exp(-delta * 16)
    tmp.first = false
    tmp.pos.set(tmp.pos.x + (cx - tmp.pos.x) * k, tmp.pos.y + (cz - tmp.pos.y) * k, tmp.pos.z + (-cy - tmp.pos.z) * k)
    camera.position.copy(tmp.pos)
    // 바라보는 곳: 캐릭터 앞 30m, 위아래는 pitch
    const ahead = 30
    tmp.look.set(camera.position.x + fx * ahead * cosP, camera.position.y + sinP * ahead, camera.position.z - fy * ahead * cosP)
    if (st.viewMode === 'third') tmp.look.y += 0.6
    camera.lookAt(tmp.look)

    // 지도 타일은 캐릭터 둘레로 받는다 (지도 카메라 대신)
    rig.following = false
    rig.focus.set(p.x, ground, -p.y)
    rig.distance = 140
    rig.viewYaw = view.yaw

    // 거리 안개: 가까운 골목 분위기 + 먼 건물은 흐리게
    if (scene.fog instanceof Fog) {
      scene.fog.near = 70
      scene.fog.far = 420
    }
  })
  return null
})
