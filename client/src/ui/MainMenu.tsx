import { useEffect, useState } from 'react'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useGame } from '../store/game'
import { useProfile } from '../store/profile'
import { playEffect } from '../lib/sound'
import { MissionSheet, useHasReward } from './MissionSheet'
import { Icon } from './Icon'
import { SettingsButton } from './SoundSettings'
import { GameButton } from './GameButton'
import { OutlinedText } from './OutlinedText'
import { TitleLogo } from './TitleLogo'
import { BORDER, FONT, INK, NIGHT_BG, TEXT_STROKE } from './theme'

const MENU_BG = require('../../assets/main/menu-bg.jpg')

/**
 * 첫 화면: 타이틀, 연구소 돈, 출석, 게임 시작, 미션.
 * 그림(배경·타이틀 로고)은 아직 없어서 글자와 단색으로 그린다 (docs/IMAGES.md).
 * 연구소·랭킹 메뉴는 7단계에서 붙인다.
 */
export function MainMenu() {
  const insets = useSafeAreaInsets()
  const openPick = useGame((s) => s.openPick)
  const [missions, setMissions] = useState(false)
  const coins = useProfile((s) => s.profile?.coins)
  const profileError = useProfile((s) => s.error)
  const attended = useProfile((s) => s.profile?.attendance.claimedToday ?? true)
  const gained = useProfile((s) => s.gained)
  const hasReward = useHasReward()
  const [toast, setToast] = useState<number | null>(null)

  // 메뉴에 올 때마다 연구소 돈·미션을 새로 받는다
  useEffect(() => {
    void useProfile.getState().refresh()
  }, [])

  // 보상을 받으면 잠깐 "+15"
  useEffect(() => {
    if (!gained || Date.now() - gained.at > 1000) return
    setToast(gained.amount)
    const timer = setTimeout(() => setToast(null), 1800)
    return () => clearTimeout(timer)
  }, [gained])

  return (
    <View style={StyleSheet.absoluteFill}>
      {/* 배경은 노치·홈 바 밑까지 */}
      <View style={[styles.bg, { top: -insets.top, bottom: -insets.bottom }]} pointerEvents="none">
        <Image source={MENU_BG} style={StyleSheet.absoluteFill} resizeMode="cover" />
        {/* 아래쪽 버튼 자리는 어둡게 깔아 글자·버튼이 잘 보이게 */}
        <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 1 1">
          <Defs>
            <LinearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={NIGHT_BG} stopOpacity={0.15} />
              <Stop offset="0.55" stopColor={NIGHT_BG} stopOpacity={0.1} />
              <Stop offset="1" stopColor={NIGHT_BG} stopOpacity={0.75} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="1" height="1" fill="url(#scrim)" />
        </Svg>
      </View>

      <View style={styles.column}>
        <View style={styles.topBar}>
          <View style={styles.coins}>
            <Icon name="coin" size={26} />
            <Text style={styles.coinLabel}>연구소 돈</Text>
            <Text style={styles.coinText}>{coins ?? '…'}</Text>
          </View>
          <SettingsButton style={styles.round} />
        </View>

        <View style={styles.logo} pointerEvents="none">
          <TitleLogo />
          <Text style={styles.tagline}>우리 동네 마트를 지키고 길목을 막아 버텨라</Text>
        </View>

        <View style={styles.bottom}>
          {profileError && <Text style={styles.error}>{profileError}</Text>}
          {!attended && (
            <GameButton label="오늘의 출석 보상 받기" color="green" size="sm" icon={<Icon name="gift" size={26} />} onPress={() => (playEffect('win'), useProfile.getState().attend())} />
          )}
          <GameButton label="게임 시작" sub="우리 동네 고르기" color="yellow" size="lg" icon={<Icon name="map" size={40} />} onPress={() => (playEffect('tap'), openPick())} />
          <GameButton label="미션" color="white" size="sm" icon={<Icon name="clipboard" size={26} />} badge={hasReward} onPress={() => (playEffect('tap'), setMissions(true))} />
        </View>
      </View>

      {toast !== null && (
        <View style={styles.toast} pointerEvents="none">
          <Icon name="coin" size={24} />
          <OutlinedText style={styles.toastText} stroke={TEXT_STROKE}>
            +{toast}
          </OutlinedText>
        </View>
      )}

      {missions && (
        <View style={styles.sheetLayer}>
          <Pressable style={[styles.sheetDim, { top: -insets.top, bottom: -insets.bottom }]} onPress={() => setMissions(false)} />
          <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
            <MissionSheet onClose={() => setMissions(false)} />
          </ScrollView>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  bg: { position: 'absolute', left: 0, right: 0, backgroundColor: NIGHT_BG },
  column: { flex: 1, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 18 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  coins: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 42,
    paddingHorizontal: 12,
    borderRadius: 21,
    backgroundColor: '#ffffff',
    borderWidth: BORDER,
    borderColor: INK,
  },
  coinLabel: { fontFamily: FONT.body, fontSize: 12, color: '#5b6593' },
  coinText: { fontFamily: FONT.button, fontSize: 18, color: INK },
  round: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#ffffff', borderWidth: BORDER, borderColor: INK, alignItems: 'center', justifyContent: 'center' },
  logo: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  tagline: { fontFamily: FONT.body, fontSize: 14, color: '#ffffff', marginTop: 8, textShadowColor: '#000000', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
  bottom: { gap: 10 },
  error: { fontFamily: FONT.body, fontSize: 13, color: '#fecaca', textAlign: 'center' },
  toast: { position: 'absolute', top: 70, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6 },
  toastText: { fontFamily: FONT.title, fontSize: 26, color: '#ffda6b' },
  sheetLayer: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  sheetDim: { position: 'absolute', left: 0, right: 0, backgroundColor: 'rgba(15,23,42,0.6)' },
  sheetScroll: { flexGrow: 0, maxHeight: '85%' },
  sheetContent: { padding: 12, paddingBottom: 16 },
})
