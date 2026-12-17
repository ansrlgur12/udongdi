import { useEffect, useRef } from 'react'
import { Animated, Easing, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { unproject } from '@udongdi/shared/geo'
import type { LatLng } from '@udongdi/shared/types'
import type { CameraRig } from '../map/cameraRig'
import { reversePlace } from '../api/place'
import { fetchSpotCheck } from '../api/map'
import { useGame, type Spot } from '../store/game'
import { useCenterPin } from '../store/centerPin'
import { BORDER, FONT, INK } from './theme'

/** 지도가 움직였는지 이만큼마다 본다 */
const POLL_MS = 150
/** 이만큼(m) 안에서만 움직였으면 멈춘 것으로 본다 */
const STILL_M = 0.5
/** 멈춘 채로 이만큼 지나면 핀 아래 이름·길을 찾는다 (손을 떼고 지도가 미끄러지는 동안은 기다린다) */
const SETTLE_TICKS = 2

/** 맵 중심 핀 색 */
export const PIN_COLOR = '#e5484d'
const PIN_W = 44
const PIN_H = 56
/** 지도를 움직이는 동안 핀이 떠오르는 높이 (px) */
const LIFT_PX = 14

const sameLatLng = (a: LatLng, b: LatLng) => a.lat === b.lat && a.lng === b.lng

/**
 * 핀 아래 지점의 이름과 가까운 길을 찾는다. 그 사이 지도를 또 움직였으면 결과를 버린다
 */
function resolve(latLng: LatLng) {
  const pending: Spot = { latLng, name: '위치를 확인하는 중…', resolving: true, road: 'checking' }
  useCenterPin.getState().set({ spot: pending })
  const fallback = `${latLng.lat.toFixed(5)}, ${latLng.lng.toFixed(5)}`
  const name = reversePlace(latLng)
    .then((p) => ({ name: p.name, address: p.address }))
    .catch(() => ({ name: fallback, address: '이름을 찾지 못했어요' }))
  const road = fetchSpotCheck(latLng)
    .then((r): Spot['road'] => (r.road ? r.road.distanceM : (r.reason ?? 'none')))
    .catch(() => undefined)
  void Promise.all([name, road]).then(([found, roadInfo]) => {
    const now = useCenterPin.getState().spot
    if (now && sameLatLng(now.latLng, latLng)) useCenterPin.getState().set({ spot: { latLng, ...found, road: roadInfo } })
  })
}

/**
 * 지도 한가운데 고정된 핀 (카카오 택시처럼 지도를 움직여 핀 아래 위치를 맞춘다).
 * 지도를 끄는 동안 핀이 떠오르고, 손을 떼고 멈추면 내려앉으며 그 자리 이름을 말풍선에 보여 준다.
 * 터치는 받지 않는다 (지도 조작이 그대로 아래로 간다)
 */
export function CenterPin({ rig }: { rig: CameraRig }) {
  const spot = useCenterPin((s) => s.spot)
  const moving = useCenterPin((s) => s.moving)
  const lift = useRef(new Animated.Value(0)).current

  // 지도 중심(rig.focus)을 지켜보다 멈추면 그 자리를 찾는다
  useEffect(() => {
    let lastX = Number.NaN
    let lastZ = Number.NaN
    let still = 0
    const timer = setInterval(() => {
      const { x, z } = rig.focus
      const moved = !(Math.abs(x - lastX) < STILL_M && Math.abs(z - lastZ) < STILL_M)
      lastX = x
      lastZ = z
      const pin = useCenterPin.getState()
      if (moved) {
        still = 0
        if (!pin.moving) pin.set({ moving: true })
        return
      }
      still++
      if (still === SETTLE_TICKS) {
        pin.set({ moving: false })
        // 월드 (x, z) → 로컬 (x, -z). 지도 좌표 기준점은 지금 맵 중심
        resolve(unproject({ x, y: -z }, useGame.getState().center.latLng))
      }
    }, POLL_MS)
    return () => {
      clearInterval(timer)
      useCenterPin.getState().set({ spot: null, moving: false })
    }
  }, [rig])

  useEffect(() => {
    Animated.timing(lift, { toValue: moving ? 1 : 0, duration: moving ? 120 : 180, easing: Easing.out(Easing.quad), useNativeDriver: true }).start()
  }, [moving, lift])

  const color = PIN_COLOR
  const translateY = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -LIFT_PX] })
  const shadowScale = lift.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] })
  const bad = spot && (spot.road === 'none' || spot.road === 'island' || spot.road === 'abroad')
  const label = moving || !spot ? null : spot.name

  return (
    <View style={styles.anchor} pointerEvents="none">
      {/* 핀 끝이 정확히 지도 가운데(카메라가 바라보는 곳)에 오도록 anchor가 가운데 점이다 */}
      <Animated.View style={[styles.shadow, { transform: [{ scale: shadowScale }] }]} />
      <Animated.View style={[styles.pin, { transform: [{ translateY }] }]}>
        {label && (
          <View style={styles.bubbleWrap}>
            <Text style={[styles.bubble, bad && styles.bubbleBad, spot?.resolving && styles.bubbleDim]} numberOfLines={1}>
              {bad ? '여기는 고를 수 없어요' : label}
            </Text>
            <Text style={[styles.tail, bad && styles.tailBad]}>▼</Text>
          </View>
        )}
        <Svg width={PIN_W} height={PIN_H} viewBox="0 0 44 56">
          <Path d="M22 54 C22 54 4 32 4 20 A18 18 0 1 1 40 20 C40 32 22 54 22 54 Z" fill={color} stroke={INK} strokeWidth={2.4} strokeLinejoin="round" />
          <Circle cx={22} cy={20} r={7.5} fill="#ffffff" stroke={INK} strokeWidth={1.6} />
        </Svg>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', left: '50%', top: '50%', width: 0, height: 0 },
  pin: { position: 'absolute', bottom: 0, left: -140, width: 280, alignItems: 'center' },
  shadow: { position: 'absolute', top: -4, left: -9, width: 18, height: 8, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.3)' },
  bubbleWrap: { alignItems: 'center', marginBottom: 2, maxWidth: 260 },
  bubble: {
    fontFamily: FONT.button,
    fontSize: 15,
    color: '#ffffff',
    backgroundColor: INK,
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: '#ffffff',
    paddingHorizontal: 12,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  bubbleBad: { backgroundColor: '#dc2626' },
  bubbleDim: { color: '#c5cbe0' },
  tail: { fontFamily: FONT.body, fontSize: 11, color: INK, marginTop: -4 },
  tailBad: { color: '#dc2626' },
})
