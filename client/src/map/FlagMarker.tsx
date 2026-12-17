import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber/native'
import { BufferAttribute, Color, DoubleSide, PlaneGeometry, type Group } from 'three'
import type { Point } from '@udongdi/shared/types'
import type { CameraRig } from './cameraRig'
import { heightAt } from './terrain'

/** 깃발 크기(m). 카메라가 멀어지면 이 배율로 키워 멀리서도 잘 보이게 */
const FLAG_POLE_M = 30
const FLAG_W = 14
const FLAG_H = 9
const FLAG_SCALE_PER_DISTANCE = 1 / 240
/** 천이 펄럭이는 세기와 빠르기 */
const WAVE_AMP = 1.3
const WAVE_SPEED = 3.2

/** 펄럭이는 천: 깃대 쪽은 고정, 끝으로 갈수록 크게 흔들린다. 가운데에 흰 띠 */
function buildCloth(color: string) {
  const geometry = new PlaneGeometry(FLAG_W, FLAG_H, 16, 6)
  geometry.translate(FLAG_W / 2, 0, 0)
  const pos = geometry.getAttribute('position')
  const base = new Color(color)
  const light = base.clone().lerp(new Color('#ffffff'), 0.85)
  const colors = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    const c = Math.abs(y) < FLAG_H * 0.12 ? light : base
    colors.set([c.r, c.g, c.b], i * 3)
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

/** 깃발 (고른 맵 중심). 흰 깃대 끝에 금색 구슬, 천은 바람에 펄럭인다 */
export function FlagMarker({ point, color, rig }: { point: Point; color: string; rig: CameraRig }) {
  const ref = useRef<Group>(null)
  const cloth = useMemo(() => buildCloth(color), [color])
  const rest = useMemo(() => Float32Array.from(cloth.getAttribute('position').array as Float32Array), [cloth])
  useEffect(() => () => cloth.dispose(), [cloth])
  const [x, y] = point

  useFrame(({ clock }) => {
    const group = ref.current
    if (!group) return
    group.scale.setScalar(Math.max(1, rig.distance * FLAG_SCALE_PER_DISTANCE))
    group.position.y = heightAt(x, y)
    // 천이 늘 카메라 쪽 옆면을 보이게
    group.rotation.y = rig.yaw
    const pos = cloth.getAttribute('position') as BufferAttribute
    const t = clock.elapsedTime * WAVE_SPEED
    for (let i = 0; i < pos.count; i++) {
      const px = rest[i * 3]
      const k = px / FLAG_W
      pos.setZ(i, Math.sin(px * 0.45 - t) * WAVE_AMP * k)
      pos.setY(i, rest[i * 3 + 1] - k * k * 0.8 + Math.sin(px * 0.3 - t * 0.7) * 0.25 * k)
    }
    pos.needsUpdate = true
    cloth.computeVertexNormals()
  })

  return (
    <group ref={ref} position={[x, 0, -y]}>
      {/* 받침 */}
      <mesh position={[0, 0.6, 0]}>
        <cylinderGeometry args={[2.4, 3, 1.2, 20]} />
        <meshLambertMaterial color="#e2e8f0" />
      </mesh>
      {/* 깃대 */}
      <mesh position={[0, FLAG_POLE_M / 2, 0]}>
        <cylinderGeometry args={[0.45, 0.6, FLAG_POLE_M, 12]} />
        <meshLambertMaterial color="#f8fafc" />
      </mesh>
      {/* 꼭대기 금색 구슬 */}
      <mesh position={[0, FLAG_POLE_M + 0.9, 0]}>
        <sphereGeometry args={[1.3, 16, 12]} />
        <meshLambertMaterial color="#fbbf24" emissive="#7c4a03" />
      </mesh>
      <mesh geometry={cloth} position={[0.5, FLAG_POLE_M - FLAG_H / 2 - 0.6, 0]}>
        <meshLambertMaterial vertexColors side={DoubleSide} />
      </mesh>
      {/* 꽂힌 자리 그림자 */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.08, 0]}>
        <circleGeometry args={[4.5, 20]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.22} />
      </mesh>
    </group>
  )
}
