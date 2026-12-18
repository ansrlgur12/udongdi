import { useEffect, useRef, useState } from 'react'
import { PanResponder, StyleSheet, View, type ViewStyle } from 'react-native'
import { BORDER, INK } from './theme'

const SIZE = 132
const KNOB = 56
const MAX = (SIZE - KNOB) / 2
/** 이보다 덜 밀면 선다 (0~1) */
const DEAD = 0.25
/** 누르고 있는 동안 이 간격(ms)으로 방향을 다시 보낸다 (카메라를 돌려도 화면 방향대로 가게) */
const REPEAT_MS = 100

/**
 * 화면 왼쪽 아래 조이스틱. onChange(x, y): 화면 기준 방향 (x 오른쪽, y 아래, 길이 0~1). 놓으면 (0, 0)
 */
export function Joystick({ onChange, style }: { onChange: (x: number, y: number) => void; style?: ViewStyle }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 })
  const dir = useRef({ x: 0, y: 0 })
  const cb = useRef(onChange)
  cb.current = onChange

  useEffect(() => {
    const t = setInterval(() => {
      if (dir.current.x !== 0 || dir.current.y !== 0) cb.current(dir.current.x, dir.current.y)
    }, REPEAT_MS)
    return () => clearInterval(t)
  }, [])

  const [responder] = useState(() => {
    const move = (dx: number, dy: number) => {
      const l = Math.sqrt(dx * dx + dy * dy)
      const k = l > MAX ? MAX / l : 1
      const x = dx * k
      const y = dy * k
      setKnob({ x, y })
      const amount = Math.min(1, l / MAX)
      dir.current = amount < DEAD ? { x: 0, y: 0 } : { x: x / MAX, y: y / MAX }
      cb.current(dir.current.x, dir.current.y)
    }
    const release = () => {
      setKnob({ x: 0, y: 0 })
      dir.current = { x: 0, y: 0 }
      cb.current(0, 0)
    }
    // 처음 누른 곳에서 조이스틱 가운데까지 거리를 더해, 바깥쪽을 눌러도 바로 그 방향으로
    let ox = 0
    let oy = 0
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        ox = e.nativeEvent.locationX - SIZE / 2
        oy = e.nativeEvent.locationY - SIZE / 2
        move(ox, oy)
      },
      onPanResponderMove: (_, g) => move(ox + g.dx, oy + g.dy),
      onPanResponderRelease: release,
      onPanResponderTerminate: release,
    })
  })

  return (
    <View style={[styles.base, style]} {...responder.panHandlers}>
      <View pointerEvents="none" style={[styles.knob, { transform: [{ translateX: knob.x }, { translateY: knob.y }] }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  base: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    backgroundColor: 'rgba(255,255,255,0.35)',
    borderWidth: BORDER,
    borderColor: 'rgba(23,28,58,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: 'rgba(255,255,255,0.95)', borderWidth: BORDER, borderColor: INK },
})
