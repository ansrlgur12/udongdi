import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useGame } from '../store/game'
import { useSave } from '../lib/saveGame'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { Icon } from './Icon'
import { PIN_COLOR } from './CenterPin'
import { BORDER, FONT, INK, LIP } from './theme'
import { SIM } from '@udongdi/shared/sim'

const RADIUS = 26

/**
 * 고른 동네의 3D 지도 아래 패널. 고른 곳을 보여 주고, 게임을 시작하거나 다시 고르거나 메뉴로 간다.
 * "이 동네에서 게임 시작"을 누르면 4단계 첫 플레이판(PlayPanel)으로 간다
 */
export function MapPanel() {
  const insets = useSafeAreaInsets()
  const center = useGame((s) => s.center)
  const { backToPick, setScreen, openVerify, openPlay, openShoot } = useGame()
  const save = useSave((s) => s.meta)
  // 시작을 누르면 모드를 고른다 (저장한 기지가 있으면 버린다고 알린다)
  const [choosing, setChoosing] = useState(false)
  useEffect(() => {
    void useSave.getState().refresh()
  }, [])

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
      {choosing ? (
        <>
          {save && (
            <Text style={styles.warn}>
              저장한 기지({save.mode === 'wave' ? '웨이브' : '인피니티'} {save.wave}웨이브)를 버리고 이 동네에서 1웨이브부터 시작해요 (기지 초기화)
            </Text>
          )}
          <GameButton label="웨이브 모드" sub={`${SIM.waveModeWaves}웨이브를 다 막으면 승리 · 10·20웨이브 보스`} color="yellow" size="md" onPress={() => (playEffect('tap'), setChoosing(false), openPlay('wave'))} />
          <GameButton label="인피니티 모드" sub="무너질 때까지 끝없이 · 몇 웨이브 버텼는지가 기록" color="purple" size="md" onPress={() => (playEffect('tap'), setChoosing(false), openPlay('infinity'))} />
          <GameButton label="슈팅 모드 (시험판)" sub="우리 동네를 직접 걸으며 몰려오는 몬스터를 쏜다 · 카드로 강화" color="red" size="md" onPress={() => (playEffect('tap'), setChoosing(false), openShoot())} />
          <GameButton label="취소" color="white" size="sm" onPress={() => setChoosing(false)} />
        </>
      ) : (
        <>
          <GameButton label="이 동네에서 게임 시작" color="yellow" size="md" onPress={() => (playEffect('tap'), setChoosing(true))} />
          {/* 1단계 지도 검증 (개발용). 개발 빌드에서만 */}
          {__DEV__ && <GameButton label="길 막기 검증 (개발용)" color="purple" size="sm" onPress={() => (playEffect('tap'), openVerify())} />}
        </>
      )}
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
  row: { flexDirection: 'row', gap: 10 },
  warn: { fontFamily: FONT.body, fontSize: 13, color: '#b45309', textAlign: 'center' },
  half: { flex: 1 },
})
