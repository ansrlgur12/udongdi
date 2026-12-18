import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SIM } from '@udongdi/shared/sim'
import { useGame } from '../store/game'
import { PLAY_LAST_WAVE, usePlay, type Tool } from '../store/play'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { BORDER, FONT, INK, LIP } from './theme'

const RADIUS = 26

const TOOLS: Array<{ tool: Tool; label: string; cost?: number }> = [
  { tool: 'walk', label: '이동' },
  { tool: 'barricade', label: '바리게이트', cost: SIM.barricade.cost },
  { tool: 'tower', label: '타워', cost: SIM.tower.cost },
  { tool: 'barracks', label: '병영', cost: SIM.barracks.cost },
]

const PHASE_LABEL: Record<string, string> = { prep: '준비', wave: '웨이브', rest: '정비', won: '승리', lost: '패배' }

/** 도구마다 무엇을 탭하면 되는지 */
function hint(tool: Tool, hasBase: boolean): string {
  if (!hasBase) return '편의점·마트를 탭해 본진으로 점령하세요 (첫 점령은 무료)'
  switch (tool) {
    case 'walk':
      return '길을 탭하면 캐릭터가 가요. 병영을 탭하면 병력을 뽑아요'
    case 'barricade':
      return '길을 탭해 바리게이트를 세워요. 세운 바리게이트를 탭하면 철거'
    case 'tower':
      return '가게가 아닌 건물을 탭하면 타워로 바꿔요'
    case 'barracks':
      return '가게가 아닌 건물을 탭하면 병영으로 바꿔요'
  }
}

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const p = Math.max(0, Math.min(1, max > 0 ? value / max : 0))
  return (
    <View style={styles.barTrack}>
      <View style={[styles.barFill, { width: `${p * 100}%`, backgroundColor: color }]} />
    </View>
  )
}

/** 4단계 게임 화면 아래 패널: 돈·웨이브·체력, 도구, 병영, 속도, 끝났을 때 결과 */
export function PlayPanel() {
  const insets = useSafeAreaInsets()
  const closePlay = useGame((s) => s.closePlay)
  const center = useGame((s) => s.center)
  const { status, error, snap, tool, selected, speed, toast, confirm, confirmPlan, cancelPlan, setTool, trainTroop, deselect, nextSpeed, restart, start } = usePlay()

  // 알림은 잠깐 보이고 사라진다
  const [shownToast, setShownToast] = useState<string | null>(null)
  useEffect(() => {
    if (!toast) return
    setShownToast(toast.text)
    const t = setTimeout(() => setShownToast(null), 2200)
    return () => clearTimeout(t)
  }, [toast])

  const frame = (children: React.ReactNode) => (
    <View style={[styles.panel, { marginBottom: -insets.bottom, paddingBottom: 12 + insets.bottom }]}>{children}</View>
  )

  if (status === 'loading' || status === 'idle')
    return frame(
      <View style={styles.row}>
        <ActivityIndicator color={INK} />
        <Text style={styles.body}>동네 길과 가게로 판을 만드는 중…</Text>
      </View>,
    )

  if (status === 'error' || !snap)
    return frame(
      <>
        <Text style={styles.error}>{error ?? '판을 만들지 못했어요'}</Text>
        <View style={styles.row}>
          <GameButton style={styles.half} label="다시 시도" color="yellow" size="sm" onPress={() => void start(center.latLng)} />
          <GameButton style={styles.half} label="지도로" color="navy" size="sm" onPress={closePlay} />
        </View>
      </>,
    )

  const over = snap.phase === 'won' || snap.phase === 'lost'

  return (
    <>
      {shownToast && (
        <View pointerEvents="none" style={styles.toastWrap}>
          <Text style={styles.toast}>{shownToast}</Text>
        </View>
      )}
      {over && (
        <View style={styles.overlay}>
          <View style={styles.result}>
            <Text style={[styles.resultTitle, { color: snap.phase === 'won' ? '#16a34a' : '#dc2626' }]}>
              {snap.phase === 'won' ? `${PLAY_LAST_WAVE}웨이브 방어 성공!` : '본진을 지키지 못했어요'}
            </Text>
            <Text style={styles.body}>
              웨이브 {snap.wave} · 처치 {snap.kills}
            </Text>
            <GameButton label="다시 하기" color="yellow" size="md" onPress={() => (playEffect('tap'), restart())} />
            <GameButton label="지도로" color="navy" size="sm" onPress={() => (playEffect('tap'), closePlay())} />
          </View>
        </View>
      )}
      {frame(
        <>
          <View style={styles.statusRow}>
            <Text style={styles.money}>
              💰 {snap.money} <Text style={styles.income}>+{snap.income}/초</Text>
            </Text>
            <Text style={styles.wave}>
              웨이브 {snap.wave}/{PLAY_LAST_WAVE} · {PHASE_LABEL[snap.phase] ?? snap.phase} {snap.phase === 'wave' ? `${snap.monsters}마리` : `${snap.timer}초`}
            </Text>
          </View>
          <View style={styles.statusRow}>
            <View style={styles.hp}>
              <Text style={styles.small}>{snap.hasBase ? `본진 ${snap.baseName}` : '본진 없음'}</Text>
              <Bar value={snap.baseHp} max={snap.baseMax} color="#2563eb" />
            </View>
            <View style={styles.hp}>
              <Text style={styles.small}>캐릭터 · 병력 {snap.troops}</Text>
              <Bar value={snap.playerHp} max={SIM.player.hp} color="#16a34a" />
            </View>
          </View>

          {snap.capturing ? (
            <Text style={styles.hint}>
              {snap.capturing.name} 점령 중 {Math.round(snap.capturing.progress * 100)}%
            </Text>
          ) : (
            <Text style={styles.hint}>{hint(tool, snap.hasBase)}</Text>
          )}

          {confirm ? (
            <View style={styles.confirm}>
              <Text style={styles.confirmTitle}>{confirm.title}</Text>
              <Text style={styles.small}>지도에 주황색으로 표시한 곳이 맞나요? 다른 곳을 탭하면 옮겨요</Text>
              <View style={styles.row}>
                <GameButton style={styles.half} label="취소" color="white" size="sm" onPress={() => (playEffect('tap'), cancelPlan())} />
                <GameButton
                  style={styles.half}
                  label={confirm.action}
                  color={confirm.mark.type === 'barricade' && confirm.mark.remove ? 'red' : 'green'}
                  size="sm"
                  onPress={() => (playEffect('tap'), confirmPlan())}
                />
              </View>
            </View>
          ) : selected >= 0 ? (
            <View style={styles.row}>
              <GameButton style={styles.grow} label={`병력 뽑기 ${SIM.troop.cost}`} sub={snap.queue > 0 ? `대기 ${snap.queue}` : undefined} color="green" size="sm" onPress={() => (playEffect('tap'), trainTroop())} />
              <GameButton label="닫기" color="white" size="sm" onPress={deselect} />
            </View>
          ) : (
            <View style={styles.row}>
              {TOOLS.map((t) => (
                <Pressable key={t.tool} style={[styles.tool, tool === t.tool && styles.toolOn]} onPress={() => (playEffect('tap'), setTool(t.tool))}>
                  <Text style={[styles.toolLabel, tool === t.tool && styles.toolLabelOn]}>{t.label}</Text>
                  {t.cost !== undefined && <Text style={[styles.toolCost, tool === t.tool && styles.toolLabelOn]}>{t.cost}</Text>}
                </Pressable>
              ))}
            </View>
          )}

          <View style={styles.row}>
            <GameButton style={styles.half} label={`속도 ×${speed}`} color="blue" size="sm" onPress={nextSpeed} />
            <GameButton style={styles.half} label="그만하기" color="navy" size="sm" onPress={() => (playEffect('tap'), closePlay())} />
          </View>
        </>,
      )}
    </>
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  half: { flex: 1 },
  grow: { flex: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  money: { fontFamily: FONT.button, fontSize: 18, color: INK },
  income: { fontFamily: FONT.body, fontSize: 13, color: '#16a34a' },
  wave: { fontFamily: FONT.button, fontSize: 14, color: INK },
  hp: { flex: 1, gap: 3 },
  small: { fontFamily: FONT.body, fontSize: 12, color: '#5b6593' },
  barTrack: { height: 10, borderRadius: 5, borderWidth: 2, borderColor: INK, backgroundColor: '#ffffff', overflow: 'hidden' },
  barFill: { height: '100%' },
  hint: { fontFamily: FONT.body, fontSize: 13, color: '#5b6593', textAlign: 'center' },
  body: { fontFamily: FONT.body, fontSize: 14, color: INK, textAlign: 'center' },
  error: { fontFamily: FONT.body, fontSize: 14, color: '#dc2626', textAlign: 'center' },
  confirm: { gap: 6, padding: 10, borderRadius: 16, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#fff7ed' },
  confirmTitle: { fontFamily: FONT.button, fontSize: 16, color: INK, textAlign: 'center' },
  tool: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 14, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#ffffff' },
  toolOn: { backgroundColor: '#2563eb' },
  toolLabel: { fontFamily: FONT.button, fontSize: 14, color: INK },
  toolCost: { fontFamily: FONT.body, fontSize: 11, color: '#5b6593' },
  toolLabelOn: { color: '#ffffff' },
  toastWrap: { position: 'absolute', left: 0, right: 0, bottom: 250, alignItems: 'center', zIndex: 10 },
  toast: { fontFamily: FONT.button, fontSize: 14, color: '#ffffff', backgroundColor: 'rgba(23,28,58,0.85)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, overflow: 'hidden' },
  overlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)', zIndex: 20 },
  result: { width: '80%', gap: 12, padding: 20, borderRadius: 24, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#ffffff', alignItems: 'stretch' },
  resultTitle: { fontFamily: FONT.button, fontSize: 22, textAlign: 'center' },
})
