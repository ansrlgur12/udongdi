import { useMemo } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { DefenseStore, StoreKind } from '@udongdi/shared/types'
import { useGame } from '../store/game'
import { useDefense, type StoreFilter } from '../store/defense'
import { EDGE_COLORS, STORE_COLORS } from '../map/DefenseOverlay'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { BORDER, FONT, INK, LIP } from './theme'

const RADIUS = 26
/** 카카오 가게와 OSM 가게가 이만큼(m) 안이고 크기가 같으면 같은 가게로 본다 */
const MATCH_M = 40

const KIND_LABEL: Record<StoreKind, string> = { small: '편의점', mid: '마트', big: '대형마트' }
const FILTER_LABEL: Record<StoreFilter, string> = { both: '가게: 둘 다', kakao: '가게: 카카오', osm: '가게: OSM', none: '가게: 끄기' }

function countKinds(stores: DefenseStore[]) {
  const c: Record<StoreKind, number> = { small: 0, mid: 0, big: 0 }
  for (const s of stores) c[s.kind]++
  return c
}

/**
 * 1단계 지도 검증 화면 아래 패널 (개발용). 길을 탭해 바리게이트를 놓고,
 * 외곽에서 맵 중심까지 몬스터가 닿는지와 동네 가게 수(카카오·OSM)를 본다
 */
export function VerifyPanel() {
  const insets = useSafeAreaInsets()
  const closeVerify = useGame((s) => s.closeVerify)
  const { map, loading, error, barricades, result, storeFilter, clear, nextStoreFilter } = useDefense()

  const stores = useMemo(() => {
    if (!map) return null
    const kakao = map.stores.filter((s) => s.source === 'kakao')
    const osm = map.stores.filter((s) => s.source === 'osm')
    const matched = kakao.filter((k) => osm.some((o) => o.kind === k.kind && Math.hypot(o.x - k.x, o.y - k.y) <= MATCH_M)).length
    return { kakao: countKinds(kakao), osm: countKinds(osm), kakaoTotal: kakao.length, osmTotal: osm.length, matched, noBuilding: map.stores.filter((s) => !s.building).length }
  }, [map])

  return (
    <View style={[styles.panel, { marginBottom: -insets.bottom, paddingBottom: 12 + insets.bottom }]}>
      <Text style={styles.title}>길 막기 검증 (개발용)</Text>

      {loading && (
        <View style={styles.row}>
          <ActivityIndicator color={INK} />
          <Text style={styles.body}>반경 2km 길과 가게를 불러오는 중 (처음엔 몇 초 걸려요)</Text>
        </View>
      )}
      {error && <Text style={styles.error}>{error}</Text>}

      {map && result && stores && (
        <>
          <View style={styles.card}>
            <Text style={styles.body}>
              진입로 {map.entries.length}곳 · 바리게이트 {barricades.length}개 · 맵 중심{' '}
              <Text style={{ color: result.centerReached ? EDGE_COLORS.reached : EDGE_COLORS.safe }}>{result.centerReached ? '뚫림' : '막힘'}</Text>
            </Text>
            <View style={styles.legend}>
              <Legend color={EDGE_COLORS.reached} label="몬스터 닿음" />
              <Legend color={EDGE_COLORS.safe} label="막혀 안전" />
              <Legend color={EDGE_COLORS.detached} label="원래 안 이어짐" />
            </View>
          </View>

          <View style={styles.card}>
            <StoreLine label="카카오" counts={stores.kakao} total={stores.kakaoTotal} />
            <StoreLine label="OSM" counts={stores.osm} total={stores.osmTotal} />
            <Text style={styles.small}>
              같은 가게(40m 안) {stores.matched}곳 · 건물 못 붙임 {stores.noBuilding}곳
            </Text>
            {map.notes.map((n) => (
              <Text key={n} style={styles.small}>
                {n}
              </Text>
            ))}
          </View>
          <Text style={styles.hint}>길을 탭하면 바리게이트, 바리게이트를 다시 탭하면 치워요</Text>
        </>
      )}

      <View style={styles.row}>
        <GameButton style={styles.third} label={FILTER_LABEL[storeFilter]} color="white" size="sm" onPress={() => (playEffect('tap'), nextStoreFilter())} />
        <GameButton style={styles.third} label="모두 치우기" color="white" size="sm" disabled={barricades.length === 0} onPress={() => (playEffect('tap'), clear())} />
        <GameButton style={styles.third} label="끝내기" color="navy" size="sm" onPress={() => (playEffect('tap'), closeVerify())} />
      </View>
    </View>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <Text style={styles.small}>{label}</Text>
    </View>
  )
}

function StoreLine({ label, counts, total }: { label: string; counts: Record<StoreKind, number>; total: number }) {
  return (
    <View style={styles.storeLine}>
      <Text style={[styles.body, styles.source]}>{label}</Text>
      {(['small', 'mid', 'big'] as const).map((k) => (
        <View key={k} style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: STORE_COLORS[k] }]} />
          <Text style={styles.body}>
            {KIND_LABEL[k]} {counts[k]}
          </Text>
        </View>
      ))}
      <Text style={styles.small}>합 {total}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: {
    padding: 12,
    gap: 8,
    backgroundColor: '#f4f8ff',
    marginTop: -RADIUS,
    borderTopLeftRadius: RADIUS,
    borderTopRightRadius: RADIUS,
    borderWidth: BORDER,
    borderBottomWidth: 0,
    borderColor: INK,
  },
  title: { fontFamily: FONT.button, fontSize: 16, color: INK, textAlign: 'center' },
  card: { backgroundColor: '#ffffff', borderRadius: 16, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, paddingHorizontal: 12, paddingVertical: 8, gap: 4 },
  body: { fontFamily: FONT.body, fontSize: 13, color: INK },
  small: { fontFamily: FONT.body, fontSize: 11, color: '#5b6593' },
  hint: { fontFamily: FONT.body, fontSize: 12, color: '#5b6593', textAlign: 'center' },
  error: { fontFamily: FONT.body, fontSize: 13, color: '#c0392b', textAlign: 'center' },
  legend: { flexDirection: 'row', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 12, height: 12, borderRadius: 3, borderWidth: 1, borderColor: INK },
  storeLine: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  source: { width: 44, fontFamily: FONT.button },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  third: { flex: 1 },
})
