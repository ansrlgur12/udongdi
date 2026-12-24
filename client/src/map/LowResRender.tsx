import { useFrame, useThree } from '@react-three/fiber/native'
import { useEffect, useMemo } from 'react'
import {
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import { useGame } from '../store/game'

/**
 * 3D를 화면보다 낮은 해상도로 그린 뒤 화면에 늘려 붙인다.
 * expo-gl은 늘 기기 해상도(아이폰 3배)로 그려서, 건물·길 무늬처럼 점마다 계산하는 그림이 많으면 버벅인다.
 * 3배 화면을 1.5배로 그리면 계산할 점이 4분의 1로 준다.
 *
 * 밝은 곳이 하얗게 날아가지 않게 중간 그림은 HalfFloat로 둔다 (톤 매핑·sRGB는 화면에 붙일 때 한다).
 * HalfFloat 그림을 못 만드는 기기나 그리다 오류가 나면 예전처럼 화면에 바로 그린다.
 */
const DPR_MAP = 2
const DPR_SHOOT = 1.5

let broken = false

/**
 * 렌더러가 원래 가진 render. r3f native는 onCreated에서 gl.render를 "그리고 곧바로 화면에 내보내기(endFrameEXP)"로 바꿔 끼우는데,
 * 중간 그림에 그릴 때는 내보내면 안 되어서 바꿔 끼우기 전 것을 따로 쥔다 (RoadScene의 makeRenderer가 채운다)
 */
const rawRender = new WeakMap<WebGLRenderer, WebGLRenderer['render']>()

/** Canvas gl 자리에 넣는 렌더러 만들기 */
export function makeRenderer(defaults: ConstructorParameters<typeof WebGLRenderer>[0]) {
  const r = new WebGLRenderer({ ...defaults, antialias: false })
  rawRender.set(r, r.render.bind(r))
  return r
}

export function LowResRender() {
  const gl = useThree((s) => s.gl)
  const shooting = useGame((s) => s.status === 'shoot')
  const ok = useMemo(() => {
    if (broken) return false
    const ctx = gl.getContext()
    // WebGL2(GLES3)에서 HalfFloat 그림에 그리려면 이 확장이 있어야 한다
    return !!(ctx.getExtension('EXT_color_buffer_half_float') || ctx.getExtension('EXT_color_buffer_float'))
  }, [gl])

  const pass = useMemo(() => {
    if (!ok) return null
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true })
    const material = new MeshBasicMaterial({ map: target.texture, depthTest: false, depthWrite: false })
    const quad = new Mesh(new PlaneGeometry(2, 2), material)
    quad.frustumCulled = false
    const scene = new Scene()
    scene.add(quad)
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
    return { target, material, quad, scene, camera, size: new Vector2() }
  }, [ok])

  useEffect(
    () => () => {
      if (!pass) return
      pass.target.dispose()
      pass.material.dispose()
      pass.quad.geometry.dispose()
    },
    [pass],
  )

  // 우선순위 1: 이 함수가 있으면 r3f는 스스로 그리지 않는다. 오류가 나면 바로 그리기로 돌아간다
  useFrame((state) => {
    const raw = rawRender.get(gl)
    const ctx = gl.getContext() as WebGLRenderingContext & { endFrameEXP?: () => void }
    // 바로 그리기: r3f가 바꿔 끼운 gl.render가 그리고 내보내기까지 한다
    if (!pass || broken || !raw) {
      gl.render(state.scene, state.camera)
      return
    }
    try {
      gl.getDrawingBufferSize(pass.size)
      const native = gl.getPixelRatio()
      const want = Math.min(native, shooting ? DPR_SHOOT : DPR_MAP)
      const k = want / native
      if (k > 0.95) {
        // 이미 충분히 낮은 해상도 기기: 늘려 붙일 필요 없음
        raw(state.scene, state.camera)
        ctx.endFrameEXP?.()
        return
      }
      const w = Math.max(1, Math.round(pass.size.x * k))
      const h = Math.max(1, Math.round(pass.size.y * k))
      const resized = pass.target.width !== w || pass.target.height !== h
      if (resized) pass.target.setSize(w, h)
      gl.setRenderTarget(pass.target)
      // 새 크기로 처음 붙였을 때 그림판이 제대로 됐는지 본다 (안 되면 까만 화면 대신 바로 그리기)
      if (resized && ctx.checkFramebufferStatus(ctx.FRAMEBUFFER) !== ctx.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete')
      raw(state.scene, state.camera)
      gl.setRenderTarget(null)
      raw(pass.scene, pass.camera)
    } catch (err) {
      console.warn('[LowResRender] 낮은 해상도 그리기 실패, 바로 그리기로', err)
      broken = true
      try {
        gl.setRenderTarget(null)
        raw(state.scene, state.camera)
      } catch {
        // 다음 프레임부터 바로 그리기
      }
    }
    ctx.endFrameEXP?.()
  }, 1)

  return null
}
