import { useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  GestureDetector,
  useLongPressGesture,
  usePanGesture,
  usePinchGesture,
  useRotationGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler'
import { CAMERA_LIMITS, clamp, panRig, type CameraRig } from './cameraRig'

const PITCH_PER_PX = 0.005
/** 지도 조작이 끝나고 이 시간(ms) 동안은 탭을 받지 않는다 */
const TAP_QUIET_MS = 350
/** 이만큼(px) 넘게 움직이면 지도 조작으로 본다 */
const MOVE_SLOP_PX = 10

/**
 * 3D 화면 위에 덮는 투명한 터치 영역. 지도 앱(카카오맵·구글지도 3D)과 같은 조작:
 * 한 손가락 끌기 = 지도 이동, 두 손가락 벌리기/오므리기 = 확대/축소,
 * 두 손가락 비틀기 = 회전, 두 손가락 함께 위아래로 끌기 = 기울기
 * 길게 누르기: onLongPress (화면 좌표). 없으면 꺼 둔다
 * 짧게 누르기: onTap (화면 좌표). 없으면 꺼 둔다.
 *   지도를 끌거나 돌리거나 확대하는 중, 그리고 그게 끝난 직후(0.35초)의 탭은 무시한다 (돌리다 건물이 눌리지 않게).
 *   손가락이 10px 넘게 움직였거나 두 손가락이 닿았으면 탭이 아니다
 * 끌어 옮기기: 한 손가락이 닿은 곳에서 drag.start가 true를 돌려주면 지도 대신 그것(핀)을 끈다
 */
export interface DragHandlers {
  /** 끌기를 시작할지. true면 지도는 움직이지 않는다 */
  start: (x: number, y: number) => boolean
  move: (x: number, y: number) => void
  end: () => void
}

interface Props {
  rig: CameraRig
  onLongPress?: (x: number, y: number) => void
  onTap?: (x: number, y: number) => void
  drag?: DragHandlers
}

export function CameraGestures({ rig, onLongPress, onTap, drag }: Props) {
  const common = { runOnJS: true, disableReanimated: true } as const
  const [height, setHeight] = useState(1)
  const dragging = useRef(false)
  /** 지도 조작이 있었던 마지막 시각, 두 손가락 이상 닿아 있는지 */
  const lastMove = useRef(0)
  const multi = useRef(false)
  const moved = () => {
    lastMove.current = Date.now()
  }

  const pan = usePanGesture({
    ...common,
    maxPointers: 1,
    onBegin: (e) => {
      dragging.current = !!drag?.start(e.x, e.y)
    },
    onUpdate: (e) => {
      if (Math.abs(e.translationX) + Math.abs(e.translationY) > MOVE_SLOP_PX) moved()
      if (dragging.current) drag?.move(e.x, e.y)
      else panRig(rig, e.changeX, e.changeY, height)
    },
    onFinalize: () => {
      if (dragging.current) drag?.end()
      dragging.current = false
    },
  })

  const tilt = usePanGesture({
    ...common,
    minPointers: 2,
    averageTouches: true,
    onBegin: () => {
      multi.current = true
      moved()
    },
    onFinalize: () => {
      multi.current = false
      moved()
    },
    onUpdate: (e) => {
      moved()
      rig.pitch = clamp(rig.pitch + e.changeY * PITCH_PER_PX, CAMERA_LIMITS.pitch.min, CAMERA_LIMITS.pitch.max)
    },
  })

  const pinch = usePinchGesture({
    ...common,
    onUpdate: (e) => {
      moved()
      if (e.scaleChange > 0) {
        rig.distance = clamp(rig.distance / e.scaleChange, CAMERA_LIMITS.distance.min, CAMERA_LIMITS.distance.max)
      }
    },
  })

  const rotation = useRotationGesture({
    ...common,
    onUpdate: (e) => {
      moved()
      rig.yaw += e.rotationChange
    },
  })

  const longPress = useLongPressGesture({
    ...common,
    enabled: !!onLongPress,
    minDuration: 450,
    onActivate: (e) => onLongPress?.(e.x, e.y),
  })

  const tap = useTapGesture({
    ...common,
    enabled: !!onTap,
    maxDuration: 300,
    maxDistance: MOVE_SLOP_PX,
    onActivate: (e) => {
      if (multi.current || Date.now() - lastMove.current < TAP_QUIET_MS) return
      onTap?.(e.x, e.y)
    },
  })

  const gesture = useSimultaneousGestures(pan, tilt, pinch, rotation, longPress, tap)

  return (
    <GestureDetector gesture={gesture}>
      <View style={StyleSheet.absoluteFill} onLayout={(e) => setHeight(e.nativeEvent.layout.height)} />
    </GestureDetector>
  )
}
