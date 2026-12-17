import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useGame } from '../store/game'
import { useCenterPin } from '../store/centerPin'
import { addRecentPlace } from '../lib/recentPlaces'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { Icon } from './Icon'
import { PIN_COLOR } from './CenterPin'
import { roadBlocked, roadNote } from './placeNotes'
import { BORDER, FONT, INK, LIP } from './theme'

const RADIUS = 26
const BLUE = '#2f6fe0'

/**
 * 가운데 핀으로 동네를 고르는 동안의 아래 패널 (카카오 택시 첫 화면처럼).
 * 핀 아래가 곧 맵 중심이다. 지도를 움직여 맞추거나 검색으로 옮기고 "이 동네로 정하기"를 누른다
 */
export function PinPanel({ onLocate }: { onLocate: () => void }) {
  const insets = useSafeAreaInsets()
  const spot = useCenterPin((s) => s.spot)
  const moving = useCenterPin((s) => s.moving)
  const locating = useGame((s) => s.locating)
  const locateError = useGame((s) => s.locateError)
  const { choose, setPlaceSheet, setScreen } = useGame()

  const settled = !moving && !!spot && !spot.resolving
  const blocked = roadBlocked(spot)
  const canPick = settled && !blocked
  const note = settled ? roadNote(spot) : null

  const title = locating ? '지금 위치를 찾는 중…' : moving || !spot ? '지도를 움직여 우리 동네를 맞춰요' : spot.name

  const commit = () => {
    const picked = useCenterPin.getState().spot
    if (!picked) return
    playEffect('tap')
    void addRecentPlace(picked)
    choose(picked)
  }

  return (
    <View style={[styles.panel, { marginBottom: -insets.bottom, paddingBottom: 12 + insets.bottom }]}>
      <View style={styles.head}>
        <Pressable style={({ pressed }) => [styles.pill, styles.backPill, pressed && styles.pillPressed]} onPress={() => (playEffect('tap'), setScreen('menu'))} hitSlop={6}>
          <Text style={styles.pillText}>메뉴로 돌아가기</Text>
        </Pressable>
        <Pressable style={({ pressed }) => [styles.pill, styles.locatePill, pressed && styles.pillPressed]} onPress={() => (playEffect('tap'), onLocate())} hitSlop={6}>
          <Text style={styles.locateText}>◎ 지금 위치</Text>
        </Pressable>
      </View>

      {/* 핀 아래 장소. 오른쪽 검색으로 이름을 찾아 옮길 수도 있다 */}
      <View style={[styles.card, blocked && settled && styles.cardBad]}>
        <View style={[styles.dot, { backgroundColor: PIN_COLOR }]} />
        <View style={styles.cardBody}>
          <Text style={styles.kind}>맵 중심 (반경 안이 맵이 돼요)</Text>
          <Text style={[styles.name, (!settled || locating) && styles.dim]} numberOfLines={1}>
            {title}
          </Text>
          {settled && spot?.address ? (
            <Text style={styles.address} numberOfLines={1}>
              {spot.address}
            </Text>
          ) : null}
          {note && <Text style={[styles.note, note.bad && styles.noteBad]}>{note.text}</Text>}
          {locateError && <Text style={styles.note}>{locateError}</Text>}
        </View>
        <Pressable style={({ pressed }) => [styles.search, pressed && styles.searchPressed]} onPress={() => (playEffect('tap'), setPlaceSheet(true))} hitSlop={6}>
          <Icon name="search" size={24} />
          <Text style={styles.searchText}>검색</Text>
        </Pressable>
      </View>

      <GameButton label="이 동네로 정하기" color="red" size="md" icon={<Icon name="flag" size={34} />} disabled={!canPick} onPress={commit} />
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
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, borderRadius: 20, borderWidth: BORDER, borderBottomWidth: LIP, paddingHorizontal: 14 },
  pillPressed: { borderBottomWidth: BORDER, marginTop: LIP - BORDER },
  backPill: { backgroundColor: '#ffffff', borderColor: BLUE },
  pillText: { fontFamily: FONT.button, fontSize: 15, color: INK },
  locatePill: { backgroundColor: '#e3edff', borderColor: '#a9c3f2' },
  locateText: { fontFamily: FONT.button, fontSize: 14, color: BLUE },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#ffffff', borderRadius: 20, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: BLUE, paddingLeft: 14, paddingRight: 10, paddingVertical: 10 },
  cardBad: { borderColor: '#e5484d', backgroundColor: '#fff1f1' },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: BORDER, borderColor: INK },
  cardBody: { flex: 1, gap: 2 },
  kind: { fontFamily: FONT.button, fontSize: 12, color: '#5b6593' },
  name: { fontFamily: FONT.button, fontSize: 18, color: INK },
  dim: { color: '#9aa3bd' },
  address: { fontFamily: FONT.body, fontSize: 12, color: '#6b7590' },
  note: { fontFamily: FONT.body, fontSize: 12, color: '#b45309' },
  noteBad: { color: '#dc2626' },
  search: { alignItems: 'center', justifyContent: 'center', width: 58, height: 58, borderRadius: 16, backgroundColor: '#eef4ff', borderWidth: BORDER, borderColor: '#c5d3ee' },
  searchPressed: { backgroundColor: '#dde7fb' },
  searchText: { fontFamily: FONT.button, fontSize: 12, color: INK },
})
