import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { SIM } from '@udongdi/shared/sim'
import type { StoreKind } from '@udongdi/shared/types'
import { useGame } from '../store/game'
import { KIND_LABEL, PLAY_LAST_WAVE, usePlay, type MenuOption } from '../store/play'
import type { CameraRig } from '../map/cameraRig'
import { STORE_PLAY_COLORS } from '../map/PlayLayer'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { ResultBox } from './ResultBox'
import { useSave } from '../lib/saveGame'
import { Joystick } from './Joystick'
import { BORDER, FONT, INK, LIP } from './theme'

const PHASE_LABEL: Record<string, string> = { prep: '준비', wave: '웨이브', rest: '정비', won: '승리', lost: '패배' }
const KINDS: StoreKind[] = ['small', 'mid', 'big']

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const p = Math.max(0, Math.min(1, max > 0 ? value / max : 0))
  return (
    <View style={styles.barTrack}>
      <View style={[styles.barFill, { width: `${p * 100}%`, backgroundColor: color }]} />
    </View>
  )
}

/** 판 중간에 그만할 때 확인 (자동 저장이 있으면 거기서 이어할 수 있다고 알린다) */
function askQuit(then: () => void) {
  const save = useSave.getState().meta
  Alert.alert('그만할까요?', save ? `${save.wave}웨이브 자동 저장부터 메뉴의 "이어하기"로 다시 할 수 있어요` : '아직 자동 저장 전이라 이 판은 사라져요 (5웨이브마다 저장)', [
    { text: '계속하기', style: 'cancel' },
    { text: '그만하기', style: 'destructive', onPress: then },
  ])
}

/**
 * 4단계 게임 화면 위에 얹는 것: 위쪽 상태(돈·웨이브·체력), 가운데 메뉴(탭한 곳에 할 일), 왼쪽 아래 조이스틱, 오른쪽 아래 속도·그만하기, 결과
 */
export function PlayHud({ rig }: { rig: CameraRig }) {
  const closePlay = useGame((s) => s.closePlay)
  const center = useGame((s) => s.center)
  const { status, error, snap, speed, toast, menu, rallyFrom, placing, choose, closeMenu, cancelRally, nextSpeed, restart, retry, steer } = usePlay()
  const { placeBegin, placeRotate, placeLength, placeConfirm, placeCancel, mode, tool, setMode, setTool, pickAllTroops, rallyHome, captureNearest } = usePlay()

  // 알림은 잠깐 보이고 사라진다
  const [shownToast, setShownToast] = useState<string | null>(null)
  useEffect(() => {
    if (!toast) return
    setShownToast(toast.text)
    const t = setTimeout(() => setShownToast(null), 2200)
    return () => clearTimeout(t)
  }, [toast])

  /** 조이스틱 (화면 기준) → 지도 방향 (로컬 x 동쪽, y 북쪽). 화면 위쪽 = 카메라가 바라보는 쪽 */
  const onStick = (jx: number, jy: number) => {
    const yaw = rig.viewYaw
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    steer(jx * c + jy * s, jx * s - jy * c)
    // 조이스틱을 쓰면 카메라가 다시 캐릭터를 따라간다
    if (jx !== 0 || jy !== 0) rig.following = true
  }

  if (status !== 'ready' || !snap)
    return (
      <View style={styles.centerWrap} pointerEvents="box-none">
        <View style={styles.card}>
          {status === 'error' ? (
            <>
              <Text style={styles.error}>{error ?? '판을 만들지 못했어요'}</Text>
              <View style={styles.row}>
                <GameButton style={styles.grow} label="다시 시도" color="yellow" size="sm" onPress={retry} />
                <GameButton style={styles.grow} label="지도로" color="navy" size="sm" onPress={closePlay} />
              </View>
            </>
          ) : (
            <View style={styles.row}>
              <ActivityIndicator color={INK} />
              <Text style={styles.body}>동네 길과 가게로 판을 만드는 중…</Text>
            </View>
          )}
        </View>
      </View>
    )

  const over = snap.phase === 'won' || snap.phase === 'lost'
  const affordable = (o: MenuOption) => o.cost === undefined || snap.money >= o.cost

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* 위: 상태 */}
      <View style={styles.top} pointerEvents="none">
        <View style={styles.statusRow}>
          <Text style={styles.money}>
            💰 {snap.money} <Text style={styles.income}>+{snap.income}/초</Text>
          </Text>
          <Text style={styles.wave}>
            {snap.mode === 'wave' ? `${snap.wave}/${PLAY_LAST_WAVE}` : `∞ ${snap.wave}`} · {PHASE_LABEL[snap.phase] ?? snap.phase}{' '}
            {snap.phase === 'wave' ? `${snap.monsters}마리${snap.boss ? ' · 보스' : snap.timer > 0 ? ` · 다음 ${snap.timer}초` : ''}` : `${snap.timer}초`}
          </Text>
        </View>
        <View style={styles.statusRow}>
          <View style={styles.hp}>
            <Text style={styles.small} numberOfLines={1}>
              {snap.hasBase ? `본진 ${snap.baseName}` : '본진 없음'}
            </Text>
            <Bar value={snap.baseHp} max={snap.baseMax} color="#2563eb" />
          </View>
          <View style={styles.hp}>
            <Text style={styles.small}>
              캐릭터 · 병력 {snap.troops} · 작업자 {snap.workers} · 바리게이트 {snap.barricades}/{snap.barricadeLimit}
            </Text>
            <Bar value={snap.playerHp} max={SIM.player.hp} color="#16a34a" />
          </View>
        </View>
        {snap.capturing ? (
          <Text style={styles.hint}>
            {snap.capturing.name} 점령 중 {Math.round(snap.capturing.progress * 100)}%
          </Text>
        ) : !snap.hasBase ? (
          <>
            {snap.thin && <Text style={styles.warn}>이 동네는 가게·건물이 적어서 난이도가 어려울 수 있습니다</Text>}
            <Text style={styles.hint}>먼저 본진을 정해요. 아래 버튼을 누르면 가장 가까운 가게로 걸어가 점령해요 (무료). 색칠된 가게를 직접 탭해도 돼요</Text>
            <GameButton label="가장 가까운 가게를 본진으로" color="yellow" size="sm" onPress={() => (playEffect('tap'), captureNearest())} />
            <View style={styles.legend}>
              {KINDS.map((k) => (
                <View key={k} style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: STORE_PLAY_COLORS[k] }]} />
                  <Text style={styles.small}>
                    {KIND_LABEL[k]} +{SIM.stores[k].income}/초
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : null}
      </View>

      {shownToast && (
        <View pointerEvents="none" style={styles.toastWrap}>
          <Text style={styles.toast}>{shownToast}</Text>
        </View>
      )}

      {/* 병력 이동: 길을 탭할 때까지 떠 있다 */}
      {rallyFrom !== null && !over && (
        <View style={styles.rallyWrap} pointerEvents="box-none">
          <View style={styles.rallyBar}>
            <Text style={styles.rallyText}>{rallyFrom.length > 1 ? '내 병력 전부' : rallyFrom[0] < 0 ? '본진 병력' : '이 병영 병력'} · 갈 곳을 탭하세요</Text>
            <Pressable onPress={rallyHome} hitSlop={8}>
              <Text style={styles.rallyHome}>원래 자리</Text>
            </Pressable>
            <Pressable onPress={cancelRally} hitSlop={8}>
              <Text style={styles.rallyCancel}>취소</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* 가운데: 탭한 곳에 할 수 있는 일 */}
      {menu && !over && (
        <View style={styles.centerWrap} pointerEvents="box-none">
          <View style={styles.menu}>
            <Text style={styles.menuTitle} numberOfLines={1}>
              {menu.title}
            </Text>
            {menu.sub ? <Text style={styles.menuSub}>{menu.sub}</Text> : null}
            {menu.barracks !== undefined && snap.queue > 0 ? <Text style={styles.menuSub}>뽑는 중 {snap.queue}명</Text> : null}
            {menu.options.map((o) => {
              const off = !!o.disabled || !affordable(o)
              return (
                <Pressable
                  key={o.label}
                  style={[styles.option, o.danger && styles.optionDanger, off && styles.optionOff]}
                  onPress={() => (playEffect('tap'), choose(o))}
                >
                  <View style={styles.grow}>
                    <Text style={[styles.optionLabel, o.danger && styles.optionLabelDanger]}>{o.label}</Text>
                    {o.detail ? <Text style={styles.optionDetail}>{o.detail}</Text> : null}
                  </View>
                  {o.cost !== undefined && <Text style={[styles.cost, !affordable(o) && styles.costShort]}>💰 {o.cost}</Text>}
                </Pressable>
              )
            })}
            <GameButton label="닫기" color="white" size="sm" onPress={closeMenu} />
          </View>
        </View>
      )}

      {/* 아래: 조이스틱, 속도·그만하기 */}
      {/* 바리게이트 놓기: 지도에서 끌거나 시작점·끝점을 탭해 그리고, 버튼으로 다듬은 뒤 놓는다 */}
      {placing && !over && (
        <View style={styles.placeWrap} pointerEvents="box-none">
          <View style={styles.placeCard}>
            <Text style={styles.placeTitle}>
              {placing.start
                ? '끝점을 탭하세요'
                : placing.ready
                  ? `바리게이트 ${Math.round(placing.len)}m · 다시 끌거나 탭하면 새로 그려요`
                  : '지도에서 끌어서 그리거나, 시작점·끝점을 탭하세요'}
            </Text>
            <Text style={styles.placeSub}>그리는 동안은 한 손가락으로 지도가 안 움직여요 (두 손가락으로 확대·회전)</Text>
            <View style={styles.row}>
              <GameButton style={styles.grow} label="↺" color="white" size="sm" onPress={() => placeRotate(15)} />
              <GameButton style={styles.grow} label="↻" color="white" size="sm" onPress={() => placeRotate(-15)} />
              <GameButton style={styles.grow} label="−" color="white" size="sm" onPress={() => placeLength(-2)} />
              <GameButton style={styles.grow} label="+" color="white" size="sm" onPress={() => placeLength(2)} />
            </View>
            <View style={styles.row}>
              <GameButton style={styles.grow} label="취소" color="navy" size="sm" onPress={placeCancel} />
              <GameButton style={styles.grow} label={`놓기 ${SIM.barricade.cost}`} color="yellow" size="sm" onPress={placeConfirm} />
            </View>
          </View>
        </View>
      )}

      {!over && <Joystick style={styles.stick} onChange={onStick} />}
      {/* 편집 모드: 위쪽 띠 + 아래 도구 줄 (관전 모드에서는 빈 건물·땅을 탭해도 아무것도 안 뜬다) */}
      {!over && mode === 'edit' && (
        <View style={styles.editBand} pointerEvents="none">
          <Text style={styles.editBandText}>편집 모드 · 시간은 계속 흘러요</Text>
        </View>
      )}
      <View style={styles.side}>
        {!over && mode === 'edit' && !placing && (
          <>
            <GameButton label="바리게이트" sub={`${SIM.barricade.cost}`} color="yellow" size="sm" onPress={() => (playEffect('tap'), placeBegin())} />
            <GameButton
              label="타워"
              sub={`${snap?.towerCost ?? ''}`}
              color={tool === 'tower' ? 'green' : 'white'}
              size="sm"
              onPress={() => (playEffect('tap'), setTool(tool === 'tower' ? null : 'tower'))}
            />
            <GameButton
              label="병영"
              sub={`${SIM.barracks.cost}`}
              color={tool === 'barracks' ? 'green' : 'white'}
              size="sm"
              onPress={() => (playEffect('tap'), setTool(tool === 'barracks' ? null : 'barracks'))}
            />
          </>
        )}
        {!over && !placing && (snap?.troops ?? 0) > 0 && (
          <GameButton label="병력 이동" color="green" size="sm" onPress={() => (playEffect('tap'), pickAllTroops())} />
        )}
        {!over && !placing && (
          <GameButton
            label={mode === 'edit' ? '편집 끝' : '편집'}
            color={mode === 'edit' ? 'purple' : 'yellow'}
            size="sm"
            onPress={() => (playEffect('tap'), setMode(mode === 'edit' ? 'watch' : 'edit'))}
          />
        )}
        <GameButton label={`×${speed}`} color="blue" size="sm" onPress={nextSpeed} />
        <GameButton label="그만" color="navy" size="sm" onPress={() => (playEffect('tap'), over ? closePlay() : askQuit(closePlay))} />
      </View>

      {over && (
        <View style={styles.overlay}>
          <ResultBox />
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
  top: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 60,
    gap: 6,
    padding: 10,
    borderRadius: 16,
    borderWidth: BORDER,
    borderColor: INK,
    backgroundColor: 'rgba(244,248,255,0.93)',
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  money: { fontFamily: FONT.button, fontSize: 17, color: INK },
  income: { fontFamily: FONT.body, fontSize: 12, color: '#16a34a' },
  wave: { fontFamily: FONT.button, fontSize: 13, color: INK },
  hp: { flex: 1, gap: 3 },
  small: { fontFamily: FONT.body, fontSize: 11, color: '#5b6593' },
  barTrack: { height: 9, borderRadius: 5, borderWidth: 2, borderColor: INK, backgroundColor: '#ffffff', overflow: 'hidden' },
  barFill: { height: '100%' },
  warn: { fontFamily: FONT.button, fontSize: 12, color: '#b45309', textAlign: 'center' },
  hint: { fontFamily: FONT.body, fontSize: 12, color: '#374151', textAlign: 'center' },
  legend: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendDot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, borderColor: INK },
  body: { fontFamily: FONT.body, fontSize: 14, color: INK, textAlign: 'center' },
  error: { fontFamily: FONT.body, fontSize: 14, color: '#dc2626', textAlign: 'center' },
  card: { width: '82%', gap: 12, padding: 16, borderRadius: 20, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#ffffff' },
  centerWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  menu: { width: '80%', maxWidth: 360, gap: 10, padding: 16, borderRadius: 22, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#ffffff' },
  menuTitle: { fontFamily: FONT.button, fontSize: 18, color: INK, textAlign: 'center' },
  menuSub: { fontFamily: FONT.body, fontSize: 13, color: '#5b6593', textAlign: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#fff7d6' },
  optionDanger: { backgroundColor: '#fee2e2' },
  optionOff: { opacity: 0.5 },
  optionLabel: { fontFamily: FONT.button, fontSize: 16, color: INK },
  optionLabelDanger: { color: '#b91c1c' },
  optionDetail: { fontFamily: FONT.body, fontSize: 11, color: '#5b6593' },
  cost: { fontFamily: FONT.button, fontSize: 15, color: INK },
  costShort: { color: '#dc2626' },
  placeWrap: { position: 'absolute', left: 0, right: 0, bottom: 170, alignItems: 'center' },
  placeCard: { width: '86%', maxWidth: 380, gap: 8, padding: 12, borderRadius: 18, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#ffffff' },
  placeSub: { fontFamily: FONT.body, fontSize: 11, color: '#5b6593', textAlign: 'center' },
  placeTitle: { fontFamily: FONT.button, fontSize: 13, color: INK, textAlign: 'center' },
  rallyWrap: { position: 'absolute', left: 0, right: 0, top: 110, alignItems: 'center' },
  rallyBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, borderWidth: BORDER, borderColor: INK, backgroundColor: '#ccfbf1' },
  rallyText: { fontFamily: FONT.button, fontSize: 14, color: INK },
  rallyHome: { fontFamily: FONT.button, fontSize: 14, color: '#0f766e' },
  rallyCancel: { fontFamily: FONT.button, fontSize: 14, color: '#b91c1c' },
  toastWrap: { position: 'absolute', left: 0, right: 0, top: 150, alignItems: 'center' },
  toast: { fontFamily: FONT.button, fontSize: 14, color: '#ffffff', backgroundColor: 'rgba(23,28,58,0.85)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, overflow: 'hidden' },
  stick: { position: 'absolute', left: 16, bottom: 24 },
  side: { position: 'absolute', right: 12, bottom: 40, gap: 8, width: 104 },
  editBand: { position: 'absolute', left: 0, right: 0, top: 118, alignItems: 'center' },
  editBandText: { fontFamily: FONT.button, fontSize: 13, color: INK, backgroundColor: '#bbf7d0', borderWidth: BORDER, borderColor: INK, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, overflow: 'hidden' },
  overlay: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  resultTitle: { fontFamily: FONT.button, fontSize: 22, textAlign: 'center' },
})
