import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useGame } from '../store/game'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { Icon } from './Icon'
import { PIN_COLOR } from './CenterPin'
import { BORDER, FONT, INK, LIP } from './theme'

const RADIUS = 26

/**
 * 고른 동네의 3D 지도 아래 패널. 0단계에서는 고른 곳을 보여 주고 다시 고르거나 메뉴로 갈 수만 있다.
 * 본진 점령·바리게이트 같은 판 진행은 4단계에서 이 자리에 붙인다
 */
export function MapPanel() {
  const insets = useSafeAreaInsets()
  const center = useGame((s) => s.center)
  const { backToPick, setScreen, openVerify } = useGame()

  return (
    <View style={[styles.panel, { marginBottom: -insets.bottom, paddingBottom: 12 + insets.bottom }]}>
      <View style={styles.card}>
        <View style={[styles.dot, { backgroundColor: PIN_COLOR }]} />
        <View style={styles.cardBody}>
          <Text style={styles.kind}>우리 동네</Text>
          <Text style={styles.name} numberOfLines={1}>
            {center.name}
          </Text>
          {center.address ? (
            <Text style={styles.address} numberOfLines={1}>
              {center.address}
            </Text>
          ) : null}
        </View>
      </View>
      <Text style={styles.soon}>여기서 본진을 점령하고 길목을 막는 게임이 곧 붙어요</Text>
      {/* 1단계 지도 검증 (개발용). 출시 전에 뺀다 */}
      <GameButton label="길 막기 검증 (개발용)" color="purple" size="sm" onPress={() => (playEffect('tap'), openVerify())} />
      <View style={styles.row}>
        <GameButton style={styles.half} label="다른 곳 고르기" color="white" size="sm" icon={<Icon name="map" size={24} />} onPress={() => (playEffect('tap'), backToPick())} />
        <GameButton style={styles.half} label="메뉴로" color="navy" size="sm" onPress={() => (playEffect('tap'), setScreen('menu'))} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: {
    padding: 12,
    gap: 10,
    backgroundColor: '#f4f8ff',
    marginTop: -RADIUS,
    borderTopLeftRadius: RADIUS,
    borderTopRightRadius: RADIUS,
    borderWidth: BORDER,
    borderBottomWidth: 0,
    borderColor: INK,
  },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#ffffff', borderRadius: 20, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, paddingHorizontal: 14, paddingVertical: 10 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: BORDER, borderColor: INK },
  cardBody: { flex: 1, gap: 2 },
  kind: { fontFamily: FONT.button, fontSize: 12, color: '#5b6593' },
  name: { fontFamily: FONT.button, fontSize: 18, color: INK },
  address: { fontFamily: FONT.body, fontSize: 12, color: '#6b7590' },
  soon: { fontFamily: FONT.body, fontSize: 13, color: '#5b6593', textAlign: 'center' },
  row: { flexDirection: 'row', gap: 10 },
  half: { flex: 1 },
})
