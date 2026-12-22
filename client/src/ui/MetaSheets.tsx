import { useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { LAB_ITEMS, labCost, SIM, type LabItem } from '@udongdi/shared/sim'
import type { RankBoard } from '@udongdi/shared/types'
import { useProfile } from '../store/profile'
import { useGame } from '../store/game'
import { fetchRank } from '../api/profile'
import { readSave } from '../lib/saveGame'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { Icon, type IconName } from './Icon'
import { CartoonTitle } from './OutlinedText'
import { BORDER, FONT, INK } from './theme'

/** 시트 틀: 머리(아이콘·이름·닫기)와 안쪽 */
function Sheet({ icon, title, color, onClose, children }: { icon: IconName; title: string; color: string; onClose: () => void; children: ReactNode }) {
  return (
    <View style={[styles.frame, { backgroundColor: color }]}>
      <View style={styles.head}>
        <View style={styles.headSide} />
        <View style={styles.ribbon}>
          <Icon name={icon} size={36} />
          <CartoonTitle size={30} light>
            {title}
          </CartoonTitle>
        </View>
        <Pressable style={styles.closeButton} onPress={onClose} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <View style={styles.inner}>{children}</View>
    </View>
  )
}

const LAB_INFO: Record<LabItem, { label: string; effect: (lv: number) => string }> = {
  income: { label: '인컴 증가', effect: (lv) => `가게 인컴 +${lv * 3}%` },
  barricadeHp: { label: '바리게이트 기본 체력', effect: (lv) => `바리게이트 체력 +${lv * 3}%` },
  startMoney: { label: '시작 돈', effect: (lv) => `시작 돈 +${lv * SIM.lab.startMoney}` },
  freeTroops: { label: '본진 무료 병력', effect: (lv) => `본진을 잡으면 병력 ${SIM.freeTroops + lv * SIM.lab.freeTroops}명` },
  speed: { label: '캐릭터 이동 속도', effect: (lv) => `이동 속도 +${lv * 3}%` },
  capture: { label: '점령 시간 단축', effect: (lv) => `점령 시간 -${lv * 3}%` },
  repair: { label: '작업자 수리 속도', effect: (lv) => `수리 속도 +${lv * 3}%` },
}

/** 게임 밖 연구소: 판 보상으로 받은 연구소 돈으로 영구 업그레이드 (항목마다 5단계) */
export function LabSheet({ onClose }: { onClose: () => void }) {
  const profile = useProfile((s) => s.profile)
  const busy = useProfile((s) => s.busy)
  const error = useProfile((s) => s.error)
  const coins = profile?.coins ?? 0

  return (
    <Sheet icon="research" title="연구소" color="#7c5cff" onClose={onClose}>
      <View style={styles.coins}>
        <Icon name="coin" size={22} />
        <Text style={styles.coinText}>연구소 돈 {profile ? coins : '…'}</Text>
      </View>
      <Text style={styles.sub}>판이 끝나면 막은 웨이브만큼 연구소 돈을 받아요. 올린 연구는 다음 판부터 계속 적용돼요</Text>
      {error && <Text style={styles.error}>{error}</Text>}
      {LAB_ITEMS.map((item) => {
        const lv = profile?.lab[item] ?? 0
        const cost = labCost(lv)
        const maxed = lv >= SIM.lab.maxLevel
        const info = LAB_INFO[item]
        return (
          <View key={item} style={styles.row}>
            <View style={styles.grow}>
              <Text style={styles.label}>
                {info.label} <Text style={styles.level}>{lv}/{SIM.lab.maxLevel}</Text>
              </Text>
              <Text style={styles.detail}>
                {lv > 0 ? `지금 ${info.effect(lv)}` : '아직 안 올렸어요'}
                {maxed ? '' : ` → ${info.effect(lv + 1)}`}
              </Text>
            </View>
            <GameButton
              style={styles.buy}
              label={maxed ? '완료' : `${cost}`}
              color={maxed ? 'white' : coins >= cost ? 'yellow' : 'white'}
              size="sm"
              disabled={maxed || busy || coins < cost || !profile}
              onPress={() => (playEffect('tap'), useProfile.getState().buyLab(item))}
            />
          </View>
        )
      })}
    </Sheet>
  )
}

/** 동네 랭킹: 저장한 기지 동네(없으면 지금 지도 기준점) 기록 */
export function RankSheet({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'wave' | 'infinity'>('wave')
  const [state, setState] = useState<{ loading: boolean; region: string | null; board: RankBoard | null; error?: string }>({ loading: true, region: null, board: null })

  useEffect(() => {
    let alive = true
    void (async () => {
      setState({ loading: true, region: null, board: null })
      const playerId = useGame.getState().playerId
      const save = await readSave()
      const at = save?.latLng ?? useGame.getState().center.latLng
      if (!playerId) return setState({ loading: false, region: null, board: null, error: '게스트 정보를 읽지 못했어요' })
      try {
        const r = await fetchRank(playerId, mode, at.lat, at.lng)
        if (alive) setState({ loading: false, region: r.region, board: r.board })
      } catch (err) {
        if (alive) setState({ loading: false, region: null, board: null, error: (err as Error).message })
      }
    })()
    return () => {
      alive = false
    }
  }, [mode])

  return (
    <Sheet icon="trophy" title="동네 랭킹" color="#f59e0b" onClose={onClose}>
      <View style={styles.tabs}>
        <GameButton style={styles.grow} label="웨이브" color={mode === 'wave' ? 'yellow' : 'white'} size="sm" onPress={() => setMode('wave')} />
        <GameButton style={styles.grow} label="인피니티" color={mode === 'infinity' ? 'yellow' : 'white'} size="sm" onPress={() => setMode('infinity')} />
      </View>
      {state.loading ? (
        <ActivityIndicator color={INK} />
      ) : state.error ? (
        <Text style={styles.error}>{state.error}</Text>
      ) : !state.region ? (
        <Text style={styles.sub}>이 위치의 동네 이름을 찾지 못했어요</Text>
      ) : (
        <>
          <Text style={styles.label}>{state.region}</Text>
          <Text style={styles.sub}>{state.board?.me ? `내 순위 ${state.board.me.rank}위 · ${state.board.me.waves}웨이브` : '아직 이 동네 기록이 없어요. 한 판 끝내면 올라가요'}</Text>
          {state.board && state.board.top.length > 0 ? (
            state.board.top.map((t) => (
              <View key={t.rank} style={[styles.rankRow, t.me && styles.rankMe]}>
                <Text style={styles.rank}>{t.rank}</Text>
                <Text style={[styles.grow, styles.detail]}>{t.me ? `${t.name} (나)` : t.name}</Text>
                <Text style={styles.label}>{t.waves}웨이브</Text>
              </View>
            ))
          ) : (
            <Text style={styles.sub}>아직 아무도 기록이 없어요. 1등을 차지해 보세요!</Text>
          )}
        </>
      )}
      <Text style={styles.sub}>저장한 기지가 있으면 그 동네, 없으면 지도에서 마지막으로 본 곳 기준이에요</Text>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  frame: { borderRadius: 28, borderWidth: BORDER, borderColor: INK, padding: 8, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center' },
  headSide: { width: 40 },
  ribbon: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  closeButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', borderWidth: BORDER, borderColor: INK, alignItems: 'center', justifyContent: 'center' },
  close: { fontFamily: FONT.body, fontSize: 18, color: INK },
  inner: { backgroundColor: '#fffaf0', borderRadius: 22, borderWidth: BORDER, borderColor: INK, padding: 10, gap: 8 },
  coins: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center' },
  coinText: { fontFamily: FONT.button, fontSize: 17, color: INK },
  sub: { fontFamily: FONT.body, fontSize: 12, color: '#5b6593', textAlign: 'center' },
  error: { fontFamily: FONT.body, fontSize: 13, color: '#dc2626', textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 14, backgroundColor: '#ffffff', borderWidth: 2, borderColor: '#e5e7eb' },
  grow: { flex: 1 },
  label: { fontFamily: FONT.button, fontSize: 15, color: INK },
  level: { fontFamily: FONT.body, fontSize: 12, color: '#7c3aed' },
  detail: { fontFamily: FONT.body, fontSize: 12, color: '#4b5563' },
  buy: { width: 86 },
  tabs: { flexDirection: 'row', gap: 8 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: '#ffffff' },
  rankMe: { backgroundColor: '#fef3c7' },
  rank: { fontFamily: FONT.button, fontSize: 16, color: INK, width: 28, textAlign: 'center' },
})
