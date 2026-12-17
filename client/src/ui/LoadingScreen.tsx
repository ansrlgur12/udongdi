import { useEffect, useRef, useState } from 'react'
import { Animated, Easing, StyleSheet, Text, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { hapticImpact } from '../lib/haptics'
import { useGame } from '../store/game'
import { loadSounds } from '../lib/sound'
import { bootStep } from '../lib/crashReport'
import { Icon } from './Icon'
import { OutlinedText } from './OutlinedText'
import { BORDER, FONT, INK, NIGHT_BG, TEXT_STROKE } from './theme'

/** 로딩 화면을 적어도 이만큼은 보여 준다 (타이틀이 나오고 막대가 차는 것까지) */
const MIN_SHOW_MS = 2300

export const TIPS = [
  '실제 우리 동네 지도가 그대로 맵이 돼요',
  '편의점은 인컴이 적지만 지키기 쉽고,\n대형마트는 인컴이 많지만 막을 길이 많아요',
  '길목에 바리게이트를 치면\n몬스터는 다른 길로 돌아와요',
  '바리게이트 옆 건물은\n타워 자리로 딱 좋아요',
]

/** 노란 막대 위 사선 무늬 */
function Stripes() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {Array.from({ length: 30 }, (_, i) => (
        <View key={i} style={[styles.stripe, { left: i * 18 - 10 }]} />
      ))}
    </View>
  )
}

/**
 * 앱을 켜면 처음 보이는 화면. 신원·대한민국 영역·소리를 준비하고 onDone을 부른다.
 * 배경·타이틀 그림이 오기 전까지는 밤 하늘 단색과 글자 타이틀 (docs/IMAGES.md)
 */
export function LoadingScreen({ onDone }: { onDone: () => void }) {
  const insets = useSafeAreaInsets()
  const [step, setStep] = useState('지도를 준비하는 중…')
  const [percent, setPercent] = useState(0)
  const progress = useRef(new Animated.Value(0)).current
  const fade = useRef(new Animated.Value(1)).current
  const title = useRef(new Animated.Value(0)).current
  const [tip] = useState(() => TIPS[Math.floor(Math.random() * TIPS.length)])

  // 타이틀이 통 튀어나온다
  useEffect(() => {
    const timer = setTimeout(() => {
      hapticImpact('heavy')
      Animated.spring(title, { toValue: 1, speed: 12, bounciness: 14, useNativeDriver: true }).start()
    }, 200)
    return () => clearTimeout(timer)
  }, [title])

  useEffect(() => {
    const id = progress.addListener(({ value }) => setPercent(Math.round(value * 100)))
    return () => progress.removeListener(id)
  }, [progress])

  useEffect(() => {
    let cancelled = false
    const started = Date.now()
    const to = (value: number, duration = 450) => Animated.timing(progress, { toValue: value, duration, easing: Easing.out(Easing.quad), useNativeDriver: false }).start()

    ;(async () => {
      to(0.2)
      bootStep('신원·지도 영역 준비 시작')
      await useGame.getState().init()
      bootStep('신원·지도 영역 준비 끝')
      to(0.65)
      setStep('소리를 준비하는 중…')
      await loadSounds()
      bootStep('소리 준비 끝')
      to(1, Math.max(350, MIN_SHOW_MS - (Date.now() - started) - 300))
      setStep('준비 완료!')
      await new Promise((r) => setTimeout(r, Math.max(350, MIN_SHOW_MS - (Date.now() - started))))
      if (cancelled) return
      Animated.timing(fade, { toValue: 0, duration: 400, useNativeDriver: true }).start(() => !cancelled && onDone())
    })()
    return () => {
      cancelled = true
    }
  }, [progress, fade, onDone])

  const barWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] })

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, { opacity: fade }]}>
      <StatusBar style="light" />

      <View style={styles.center}>
        <Animated.View
          style={[
            styles.titleBox,
            {
              opacity: title.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
              transform: [{ scale: title.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }],
            },
          ]}
        >
          <OutlinedText style={styles.title} stroke={4} depth={5} shadowColor="#000000">
            우동디
          </OutlinedText>
          <OutlinedText style={styles.subtitle} stroke={TEXT_STROKE}>
            우리동네디펜스
          </OutlinedText>
        </Animated.View>

        <View style={styles.barBlock}>
          <OutlinedText style={styles.step} stroke={TEXT_STROKE}>
            {step}
          </OutlinedText>
          <View style={styles.bar}>
            <Animated.View style={[styles.barFill, { width: barWidth }]}>
              <Stripes />
            </Animated.View>
            <View style={styles.percentBox} pointerEvents="none">
              <OutlinedText style={styles.percent} stroke={TEXT_STROKE}>
                {`${percent}%`}
              </OutlinedText>
            </View>
          </View>
        </View>
      </View>

      <View style={[styles.tip, { bottom: insets.bottom + 18 }]}>
        <View style={styles.tipBadge}>
          <Icon name="bulb" size={22} />
          <Text style={styles.tipBadgeText}>TIP</Text>
        </View>
        <View style={styles.tipLine} />
        <Text style={styles.tipText}>{tip}</Text>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  root: { backgroundColor: NIGHT_BG, overflow: 'hidden' },
  center: { flex: 1, justifyContent: 'center', gap: 60, paddingBottom: 80 },
  titleBox: { alignItems: 'center', gap: 6 },
  title: { fontFamily: FONT.title, fontSize: 72, color: '#ffda6b' },
  subtitle: { fontFamily: FONT.title, fontSize: 26, color: '#ffffff' },
  barBlock: { marginHorizontal: 36, alignItems: 'center', gap: 6 },
  step: { fontFamily: FONT.body, color: '#fff', fontSize: 20 },
  bar: { alignSelf: 'stretch', height: 30, borderRadius: 15, backgroundColor: INK, borderWidth: BORDER, borderColor: '#fff', overflow: 'hidden', justifyContent: 'center' },
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#ffc928', borderRadius: 12, overflow: 'hidden' },
  stripe: { position: 'absolute', top: -10, width: 8, height: 50, backgroundColor: 'rgba(255,255,255,0.35)', transform: [{ rotate: '30deg' }] },
  percentBox: { position: 'absolute', right: 10 },
  percent: { fontFamily: FONT.body, color: '#fff', fontSize: 15 },
  tip: {
    position: 'absolute',
    left: 24,
    right: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 22,
    borderWidth: BORDER,
    borderColor: 'rgba(255,255,255,0.25)',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  tipBadge: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#ffd84d', borderRadius: 999, paddingLeft: 4, paddingRight: 10, paddingVertical: 3 },
  tipBadgeText: { fontFamily: FONT.body, color: INK, fontSize: 15 },
  tipLine: { width: 1.5, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.4)' },
  tipText: { flex: 1, fontFamily: FONT.body, color: '#fff', fontSize: 14, lineHeight: 20 },
})
