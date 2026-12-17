import { memo, useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber/native'
import {
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  InstancedMesh,
  MeshLambertMaterial,
  Points,
  PointsMaterial,
  SphereGeometry,
  DynamicDrawUsage,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useGame } from '../store/game'
import { useDefense } from '../store/defense'
import { usePerf } from '../store/perf'
import { Swarm } from '../perf/swarm'
import { heightAt } from './terrain'
import type { CameraRig } from './cameraRig'

/**
 * 2단계 성능 검증 (개발용): 몬스터 무리를 그린다.
 *  - 가까이 보면 모델 하나를 인스턴싱으로 한 번에 그린다 (몬스터 수와 상관없이 그리기 1번)
 *  - 멀리서 보면 모델이 점보다 작아지니 빨간 점(Points, 그리기 1번)으로 바꾼다
 * 1초마다 FPS·가장 긴 프레임·계산 시간을 usePerf에 남긴다.
 */

/** 한 번에 띄울 수 있는 최대 수 */
const CAPACITY = 1000
/** 카메라가 이보다 멀면 점으로 */
const DOT_DISTANCE_M = 700
/** 모델 크기 배율 (몸 높이 약 2.6m × 이것). 멀리서도 알아보게 조금 크게 */
const MODEL_SCALE = 1.6
/** 점 크기 (화면 점, 기기 밀도를 곱한다) */
const DOT_PX = 4
/** 지형 높이를 다시 구하는 간격 (초). 타일이 늦게 들어와도 땅에 붙게 */
const HEIGHT_REFRESH_S = 5
const MONSTER_COLOR = '#dc2626'

/** 원뿔 몸 + 공 머리. 발이 y=0 */
function monsterGeometry(): BufferGeometry {
  const body = new ConeGeometry(0.7, 1.8, 6)
  body.translate(0, 0.9, 0)
  const head = new SphereGeometry(0.45, 6, 4)
  head.translate(0.15, 2.1, 0)
  const g = mergeGeometries([body.toNonIndexed(), head.toNonIndexed()])!
  body.dispose()
  head.dispose()
  return g
}

const Swarming = memo(function Swarming({ rig }: { rig: CameraRig }) {
  const map = useDefense((s) => s.map)
  const lengths = useDefense((s) => s.lengths)
  const flow = useDefense((s) => s.flow)
  const cut = useDefense((s) => s.cut)
  const monsters = useDefense((s) => s.monsters)
  const dpr = useThree((s) => s.gl.getPixelRatio())

  const swarm = useMemo(() => (map && lengths ? new Swarm(map, lengths, CAPACITY, (x, y) => heightAt(x, y)) : null), [map, lengths])
  useEffect(() => {
    if (swarm && flow) swarm.setFlow(flow, cut)
  }, [swarm, flow, cut])
  useEffect(() => {
    swarm?.setCount(monsters)
  }, [swarm, monsters])

  const mesh = useMemo(() => {
    // 몬스터는 반투명 목록에 넣어 길 색(깊이 검사 없이 그린 선) 다음에 그린다
    const m = new InstancedMesh(monsterGeometry(), new MeshLambertMaterial({ color: MONSTER_COLOR, transparent: true, opacity: 1 }), CAPACITY)
    m.instanceMatrix.setUsage(DynamicDrawUsage)
    m.frustumCulled = false
    m.renderOrder = 20
    m.count = 0
    return m
  }, [])
  const dots = useMemo(() => {
    const g = new BufferGeometry()
    const pos = new BufferAttribute(new Float32Array(CAPACITY * 3), 3)
    pos.setUsage(DynamicDrawUsage)
    g.setAttribute('position', pos)
    g.setDrawRange(0, 0)
    const p = new Points(g, new PointsMaterial({ color: MONSTER_COLOR, size: DOT_PX * dpr, sizeAttenuation: false, depthTest: false, transparent: true }))
    p.frustumCulled = false
    p.renderOrder = 21
    return p
  }, [dpr])
  useEffect(
    () => () => {
      mesh.geometry.dispose()
      ;(mesh.material as MeshLambertMaterial).dispose()
    },
    [mesh],
  )
  useEffect(
    () => () => {
      dots.geometry.dispose()
      ;(dots.material as PointsMaterial).dispose()
    },
    [dots],
  )

  const meter = useRef({ frames: 0, time: 0, worst: 0, hitches: 0, swarm: 0, height: 0 })

  useFrame((_, delta) => {
    const m = meter.current
    const dt = Math.min(delta, 0.1)
    m.frames++
    m.time += delta
    m.worst = Math.max(m.worst, delta * 1000)
    if (delta > 0.05) m.hitches++
    if (!swarm) return

    const t0 = performance.now()
    m.height += dt
    if (m.height > HEIGHT_REFRESH_S) {
      m.height = 0
      swarm.resetHeights()
    }
    swarm.step(dt)
    const asDots = rig.distance > DOT_DISTANCE_M
    let n = 0
    if (asDots) {
      const arr = (dots.geometry.attributes.position as BufferAttribute).array as Float32Array
      for (let i = 0; i < swarm.count; i++) {
        if (!swarm.alive[i]) continue
        // 로컬 (x, y) → 월드 (x, 높이, -y)
        arr[n * 3] = swarm.x[i]
        arr[n * 3 + 1] = swarm.z[i] + 2
        arr[n * 3 + 2] = -swarm.y[i]
        n++
      }
      dots.geometry.setDrawRange(0, n)
      dots.geometry.attributes.position.needsUpdate = true
      mesh.count = 0
    } else {
      const a = mesh.instanceMatrix.array as Float32Array
      for (let i = 0; i < swarm.count; i++) {
        if (!swarm.alive[i]) continue
        // 월드에서 y축으로 돌린다. 로컬 방향 h(동쪽에서 반시계) → 모델의 +x가 그쪽을 보게
        const h = swarm.heading[i]
        const c = Math.cos(h) * MODEL_SCALE
        const s = Math.sin(h) * MODEL_SCALE
        const o = n * 16
        a[o] = c
        a[o + 1] = 0
        a[o + 2] = -s
        a[o + 3] = 0
        a[o + 4] = 0
        a[o + 5] = MODEL_SCALE
        a[o + 6] = 0
        a[o + 7] = 0
        a[o + 8] = s
        a[o + 9] = 0
        a[o + 10] = c
        a[o + 11] = 0
        a[o + 12] = swarm.x[i]
        a[o + 13] = swarm.z[i]
        a[o + 14] = -swarm.y[i]
        a[o + 15] = 1
        n++
      }
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
      dots.geometry.setDrawRange(0, 0)
    }
    m.swarm += performance.now() - t0

    if (m.time >= 1) {
      usePerf.getState().set({
        fps: Math.round(m.frames / m.time),
        worstMs: Math.round(m.worst),
        hitches: m.hitches,
        swarmMs: Math.round((m.swarm / m.frames) * 100) / 100,
        alive: n,
        arrivals: swarm.arrivals,
        mode: asDots ? 'dot' : 'model',
      })
      meter.current = { frames: 0, time: 0, worst: 0, hitches: 0, swarm: 0, height: m.height }
    }
  })

  return (
    <>
      <primitive object={mesh} />
      <primitive object={dots} />
    </>
  )
})

/** 검증 화면일 때만 */
export const SwarmLayer = memo(function SwarmLayer({ rig }: { rig: CameraRig }) {
  const status = useGame((s) => s.status)
  useEffect(() => {
    if (status !== 'verify') usePerf.getState().set(null)
  }, [status])
  if (status !== 'verify') return null
  return <Swarming rig={rig} />
})
