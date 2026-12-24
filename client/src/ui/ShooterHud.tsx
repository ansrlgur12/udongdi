import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Svg, { Circle, G, Path, Polygon, Rect } from 'react-native-svg'
import { useGame } from '../store/game'
import { hurtMarks, useShooter, view } from '../store/shooter'
import { CARDS, MAX_LEVEL, synergiesUnlockedBy, SYNERGIES, hasSynergy, type Offer } from '../shooter/cards'
import { cardName } from '../shooter/sim'
import { GameButton } from './GameButton'
import { FONT, INK } from './theme'
import { playEffect } from '../lib/sound'

/**
 * 슈팅 모드 화면: 왼쪽 반은 떠 있는 조이스틱(누른 곳이 가운데), 오른쪽 반은 끌어서 시점 돌리기.
 * 위: 체력·경험치·레벨·시간·처치, 보스 체력. 오른쪽 위: 미니맵(북쪽이 위가 아니라 내가 보는 쪽이 위).
 * 가운데: 조준점, 맞은 방향(빨간 호), 화면 밖 가까운 적 화살표. 레벨업: 카드 3장. 끝: 결과.
 */

const JOY_MAX = 60
const MINI = 128
/** 미니맵에 보이는 반경 (m) */
const MINI_RANGE = 55
/** 화면 밖 적 화살표: 이 거리 안, 바라보는 쪽에서 이 각보다 벗어난 적 */
const ARROW_RANGE = 28
const ARROW_OFF_DEG = 38

export function ShooterHud() {
  const status = useShooter((s) => s.status)
  const error = useShooter((s) => s.error)
  const closeShoot = useGame((s) => s.closeShoot)

  if (status === 'loading' || status === 'idle') {
    return (
      <View style={styles.center} pointerEvents="none">
        <Text style={styles.loading}>동네 지도를 펼치는 중…</Text>
      </View>
    )
  }
  if (status === 'error') {
    return (
      <View style={styles.cover}>
        <View style={styles.box}>
          <Text style={styles.title}>지도를 못 불러왔어요</Text>
          <Text style={styles.body}>{error}</Text>
          <GameButton label="지도로 돌아가기" color="white" size="sm" onPress={closeShoot} />
        </View>
      </View>
    )
  }
  return <Playing />
}

/** 일정 간격으로 다시 그리게 하는 훅 (그 컴포넌트만) */
function useTick(ms: number) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [ms])
}

/**
 * 판 화면. 버벅이지 않게 자주 바뀌는 것(조이스틱 손잡이, 미니맵, 화살표, 체력)은 각자 따로 다시 그린다
 * (3D도 같은 자바스크립트 스레드에서 돌아서, 화면 전체를 자주 다시 그리면 3D가 끊긴다)
 */
function Playing() {
  const over = useShooter((s) => s.snap?.over ?? false)
  const offers = useShooter((s) => s.offers)
  const paused = useShooter((s) => s.paused)
  const { look, setPaused } = useShooter.getState()

  const lookPan = usePanGesture({
    runOnJS: true,
    disableReanimated: true,
    maxPointers: 1,
    minDistance: 0,
    onUpdate: (e) => look(e.changeX, e.changeY),
  })

  return (
    <View style={StyleSheet.absoluteFill}>
      {/* 터치 영역 (맨 아래): 왼쪽 조이스틱, 오른쪽 둘러보기 */}
      <View style={styles.touchRow}>
        <JoystickArea />
        <GestureDetector gesture={lookPan}>
          <View style={styles.half} />
        </GestureDetector>
      </View>

      <Crosshair />
      <TopBar />
      <Minimap />
      <Slope />
      <BossBanner />

      <View style={styles.side}>
        <Pressable style={styles.round} onPress={() => setPaused(true)}>
          <Text style={styles.roundText}>멈춤</Text>
        </Pressable>
      </View>

      {offers && <CardPick offers={offers} />}
      {paused && !offers && !over && <PauseMenu />}
      {over && <Result />}
    </View>
  )
}

/** 왼쪽 반: 누른 곳이 가운데인 조이스틱. 손잡이 움직임은 이 컴포넌트만 다시 그린다 */
function JoystickArea() {
  const move = useShooter((s) => s.move)
  const [joy, setJoy] = useState<{ ox: number; oy: number; x: number; y: number } | null>(null)
  const pan = usePanGesture({
    runOnJS: true,
    disableReanimated: true,
    maxPointers: 1,
    minDistance: 0,
    onBegin: (e) => setJoy({ ox: e.x, oy: e.y, x: 0, y: 0 }),
    onUpdate: (e) => {
      const dx = e.translationX
      const dy = e.translationY
      const l = Math.sqrt(dx * dx + dy * dy)
      const k = l > JOY_MAX ? JOY_MAX / l : 1
      setJoy((j) => (j ? { ...j, x: dx * k, y: dy * k } : j))
      if (l / JOY_MAX < 0.15) move(0, 0)
      else move((dx * k) / JOY_MAX, (dy * k) / JOY_MAX)
    },
    onFinalize: () => {
      setJoy(null)
      move(0, 0)
    },
  })
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.half}>
        {joy ? (
          <View pointerEvents="none" style={[styles.joyBase, { left: joy.ox - JOY_MAX, top: joy.oy - JOY_MAX }]}>
            <View style={[styles.joyKnob, { transform: [{ translateX: joy.x }, { translateY: joy.y }] }]} />
          </View>
        ) : (
          <Text pointerEvents="none" style={styles.joyHint}>
            여기를 눌러 걷기
          </Text>
        )}
      </View>
    </GestureDetector>
  )
}

function BossBanner() {
  const bossAt = useShooter((s) => s.bossAt)
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (bossAt <= 0) return
    setShow(true)
    const t = setTimeout(() => setShow(false), 3000)
    return () => clearTimeout(t)
  }, [bossAt])
  if (!show) return null
  return (
    <View pointerEvents="none" style={styles.bossBanner}>
      <Text style={styles.bossBannerText}>보스가 나타났다!</Text>
    </View>
  )
}

function TopBar() {
  const snap = useShooter((s) => s.snap)!
  const mm = Math.floor(snap.seconds / 60)
  const ss = String(snap.seconds % 60).padStart(2, '0')
  return (
    <View pointerEvents="none" style={styles.top}>
      <View style={styles.row}>
        <Text style={styles.level}>Lv {snap.level}</Text>
        <View style={styles.bars}>
          <View style={styles.barBack}>
            <View style={[styles.barFill, { width: `${(100 * snap.hp) / snap.maxHp}%`, backgroundColor: snap.hp / snap.maxHp < 0.3 ? '#ef4444' : '#22c55e' }]} />
            <Text style={styles.barText}>
              {snap.hp} / {snap.maxHp}
            </Text>
          </View>
          <View style={[styles.barBack, styles.xpBack]}>
            <View style={[styles.barFill, { width: `${(100 * snap.xp) / snap.need}%`, backgroundColor: '#60a5fa' }]} />
          </View>
        </View>
        <View>
          <Text style={styles.stat}>
            {mm}:{ss}
          </Text>
          <Text style={styles.statSmall}>처치 {snap.kills}</Text>
        </View>
      </View>
      {snap.boss && (
        <View style={styles.bossBar}>
          <Text style={styles.bossLabel}>보스</Text>
          <View style={[styles.barBack, { flex: 1 }]}>
            <View style={[styles.barFill, { width: `${(100 * snap.boss.hp) / snap.boss.maxHp}%`, backgroundColor: '#a855f7' }]} />
          </View>
        </View>
      )}
    </View>
  )
}

/** 화면 가운데: 조준점, 맞은 방향, 화면 밖 적 화살표 */
function Crosshair() {
  useTick(100)
  const g = useShooter.getState().game
  const [size, setSize] = useState({ w: 0, h: 0 })
  if (!g) return null
  const p = g.player
  const yaw = view.yaw
  const now = Date.now()
  const R = 70
  // 화면 기준 각: 0 = 위(앞), 시계 방향 +
  const rel = (bearing: number) => -(bearing - yaw)
  const arrows: Array<{ a: number; boss: boolean; near: number }> = []
  const off = (ARROW_OFF_DEG * Math.PI) / 180
  for (const m of g.mons) {
    const dx = m.x - p.x
    const dy = m.y - p.y
    const d = Math.sqrt(dx * dx + dy * dy)
    if (d > (m.type === 'boss' ? 80 : ARROW_RANGE)) continue
    const b = Math.atan2(-dx, dy)
    const a = Math.atan2(Math.sin(rel(b)), Math.cos(rel(b)))
    if (Math.abs(a) < off) continue
    arrows.push({ a, boss: m.type === 'boss', near: 1 - d / ARROW_RANGE })
    if (arrows.length >= 10) break
  }
  const cx = size.w / 2
  const cy = size.h / 2
  const target = !!g.assist
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {size.w > 0 && (
        <Svg width={size.w} height={size.h}>
          {/* 조준점 */}
          <G stroke={target ? '#ef4444' : '#ffffff'} strokeWidth={2}>
            <Path d={`M${cx - 12} ${cy}H${cx - 4}M${cx + 4} ${cy}H${cx + 12}M${cx} ${cy - 12}V${cy - 4}M${cx} ${cy + 4}V${cy + 12}`} />
          </G>
          <Circle cx={cx} cy={cy} r={1.6} fill={target ? '#ef4444' : '#ffffff'} />
          {/* 맞은 방향 */}
          {hurtMarks.map((h, k) => {
            const a = rel(h.bearing)
            const fade = 1 - (now - h.at) / 900
            const r = 90
            const a1 = a - 0.4
            const a2 = a + 0.4
            const x1 = cx + Math.sin(a1) * r
            const y1 = cy - Math.cos(a1) * r
            const x2 = cx + Math.sin(a2) * r
            const y2 = cy - Math.cos(a2) * r
            return <Path key={k} d={`M${x1} ${y1}A${r} ${r} 0 0 1 ${x2} ${y2}`} stroke="#ef4444" strokeWidth={9} strokeLinecap="round" opacity={Math.max(0, fade)} fill="none" />
          })}
          {/* 화면 밖 적 */}
          {arrows.map((ar, k) => {
            const x = cx + Math.sin(ar.a) * R
            const y = cy - Math.cos(ar.a) * R
            const deg = (ar.a * 180) / Math.PI
            const s = ar.boss ? 1.6 : 1
            return (
              <G key={k} transform={`translate(${x} ${y}) rotate(${deg}) scale(${s})`} opacity={ar.boss ? 1 : 0.45 + 0.55 * Math.max(0, ar.near)}>
                <Polygon points="0,-9 7,5 -7,5" fill={ar.boss ? '#a855f7' : '#f97316'} stroke={INK} strokeWidth={1.2} />
              </G>
            )
          })}
        </Svg>
      )}
    </View>
  )
}

/** 미니맵 그림 크기 (돌려도 모서리가 비지 않게 미니맵보다 크게) */
const MINI_D = Math.ceil(MINI * 1.5)
/** 건물 그림을 다시 만드는 거리 (m) */
const MINI_REDRAW_M = 12

/**
 * 내가 보는 쪽이 위인 미니맵: 건물(회색), 담(노랑), 몬스터(빨강), 보스(보라), 나(가운데 파란 삼각형).
 * 건물·담은 북쪽이 위인 그림을 한 번 만들어 두고(12m 걸을 때마다 새로) 통째로 돌리기만 한다
 */
function Minimap() {
  useTick(100)
  const g = useShooter.getState().game
  const barriers = useShooter((s) => s.barriers)
  const cache = useRef<{ g: unknown; ax: number; ay: number; d: string; fences: string } | null>(null)
  const walls = useMemo(() => {
    if (!g) return []
    return g.world.walls.map((w) => ({ ring: w.ring, cx: (w.minX + w.maxX) / 2, cy: (w.minY + w.maxY) / 2, r: Math.max(w.maxX - w.minX, w.maxY - w.minY) }))
  }, [g])
  if (!g) return null
  const p = g.player
  const k = MINI / 2 / MINI_RANGE
  const range = MINI_D / 2 / k + MINI_REDRAW_M
  let c = cache.current
  if (!c || c.g !== g || Math.hypot(c.ax - p.x, c.ay - p.y) > MINI_REDRAW_M) {
    const ax = p.x
    const ay = p.y
    const at = (x: number, y: number) => `${(MINI_D / 2 + (x - ax) * k).toFixed(1)} ${(MINI_D / 2 - (y - ay) * k).toFixed(1)}`
    let d = ''
    for (const w of walls) {
      if (Math.abs(w.cx - ax) > range + w.r || Math.abs(w.cy - ay) > range + w.r) continue
      for (let i = 0; i < w.ring.length; i += 2) d += (i === 0 ? 'M' : 'L') + at(w.ring[i], w.ring[i + 1])
      d += 'Z'
    }
    let fences = ''
    for (const b of barriers) {
      if (Math.abs(b.ax - ax) > range || Math.abs(b.ay - ay) > range) continue
      fences += 'M' + at(b.ax, b.ay) + 'L' + at(b.bx, b.by)
    }
    c = cache.current = { g, ax, ay, d, fences }
  }
  const ox = (c.ax - p.x) * k
  const oy = -(c.ay - p.y) * k
  const dots: React.ReactNode[] = []
  for (const m of g.mons) {
    const x = MINI_D / 2 + (m.x - p.x) * k
    const y = MINI_D / 2 - (m.y - p.y) * k
    if (Math.abs(x - MINI_D / 2) > MINI_D / 2 || Math.abs(y - MINI_D / 2) > MINI_D / 2) continue
    dots.push(<Circle key={m.id} cx={x} cy={y} r={m.type === 'boss' ? 5 : m.type === 'tank' ? 3 : 2} fill={m.type === 'boss' ? '#c084fc' : '#ef4444'} />)
  }
  const shift = (MINI - MINI_D) / 2
  return (
    <View pointerEvents="none" style={styles.mini}>
      <View style={{ position: 'absolute', left: shift, top: shift, width: MINI_D, height: MINI_D, transform: [{ rotate: `${view.yaw}rad` }] }}>
        {/* 건물·담 그림은 12m마다만 바뀐다: 움직임은 View 옮기기로 (그림을 다시 그리지 않게) */}
        <View style={{ position: 'absolute', width: MINI_D, height: MINI_D, transform: [{ translateX: ox }, { translateY: oy }] }}>
          <MiniStatic d={c.d} fences={c.fences} />
        </View>
        <Svg width={MINI_D} height={MINI_D} style={StyleSheet.absoluteFill}>
          {dots}
        </Svg>
      </View>
      <Svg width={MINI} height={MINI} style={StyleSheet.absoluteFill}>
        <Polygon points={`${MINI / 2},${MINI / 2 - 7} ${MINI / 2 + 5},${MINI / 2 + 5} ${MINI / 2 - 5},${MINI / 2 + 5}`} fill="#38bdf8" stroke="#fff" strokeWidth={1} />
      </Svg>
      <Text style={styles.miniNorth}>{northLabel(view.yaw)}</Text>
    </View>
  )
}

const MiniStatic = memo(function MiniStatic({ d, fences }: { d: string; fences: string }) {
  return (
    <Svg width={MINI_D} height={MINI_D}>
      <Path d={d} fill="#94a3b8" />
      <Path d={fences} stroke="#fbbf24" strokeWidth={1.4} fill="none" />
    </Svg>
  )
})

/** 미니맵 테두리에 북쪽 표시 위치 대신 간단히 바라보는 방위 */
function northLabel(yaw: number) {
  const names = ['북', '북서', '서', '남서', '남', '남동', '동', '북동']
  const k = Math.round(((((yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4))) % 8
  return `보는 쪽: ${names[k]}`
}

/** 걷는 쪽 비탈 (오르막이면 느리고 내리막이면 빠르다) */
function Slope() {
  const slope = useShooter((s) => s.snap?.slope ?? 0)
  if (Math.abs(slope) < 0.04) return null
  const up = slope > 0
  return (
    <View pointerEvents="none" style={[styles.slope, { backgroundColor: up ? 'rgba(180,83,9,0.85)' : 'rgba(3,105,161,0.85)' }]}>
      <Text style={styles.slopeText}>
        {up ? '⬈ 오르막' : '⬊ 내리막'} {Math.round(Math.abs(slope) * 100)}% · {up ? '느려요' : '빨라요'}
      </Text>
    </View>
  )
}

function CardPick({ offers }: { offers: Offer[] }) {
  const g = useShooter.getState().game
  const choose = useShooter((s) => s.choose)
  if (!g) return null
  const owned = Object.keys(g.load).filter((k) => g.load[k as keyof typeof g.load])
  const active = SYNERGIES.filter((s) => hasSynergy(g.load, s.id))
  return (
    <View style={styles.cover}>
      <Text style={styles.levelUp}>레벨 업! 하나를 고르세요</Text>
      <View style={styles.cards}>
        {offers.map((o, i) => {
          const info = o.card === 'snack' ? null : CARDS[o.card]
          const syn = o.card === 'snack' ? [] : synergiesUnlockedBy(g.load, o.card)
          return (
            <Pressable key={i} style={[styles.card, { borderColor: info?.color ?? '#fb923c' }]} onPress={() => (playEffect('tap'), choose(o))}>
              <Text style={[styles.cardKind, { backgroundColor: info?.color ?? '#fb923c' }]}>{info ? (info.kind === 'weapon' ? '무기' : '유틸') : '회복'}</Text>
              <Text style={styles.cardName}>{cardName(o.card)}</Text>
              <Text style={styles.cardLv}>{info ? (o.level === 1 ? '새로!' : `Lv ${o.level - 1} → ${o.level}${o.level === MAX_LEVEL ? ' (최대)' : ''}`) : ''}</Text>
              <Text style={styles.cardText}>{info ? info.text(o.level) : '체력 30 회복'}</Text>
              {syn.map((s) => (
                <Text key={s.id} style={styles.cardSyn}>
                  ✦ 시너지 {s.name}: {s.text}
                </Text>
              ))}
            </Pressable>
          )
        })}
      </View>
      <Text style={styles.owned}>
        가진 것: {owned.map((k) => `${cardName(k as never)} ${g.load[k as keyof typeof g.load]}`).join(' · ')}
      </Text>
      {active.length > 0 && <Text style={styles.owned}>켜진 시너지: {active.map((s) => s.name).join(' · ')}</Text>}
    </View>
  )
}

function PauseMenu() {
  const { setPaused, restart } = useShooter.getState()
  const closeShoot = useGame((s) => s.closeShoot)
  const g = useShooter.getState().game
  return (
    <View style={styles.cover}>
      <View style={styles.box}>
        <Text style={styles.title}>잠깐 멈춤</Text>
        {g && (
          <Text style={styles.body}>
            {Object.keys(g.load)
              .map((k) => `${cardName(k as never)} Lv ${g.load[k as keyof typeof g.load]}`)
              .join('\n')}
          </Text>
        )}
        <GameButton label="계속하기" color="yellow" size="md" onPress={() => setPaused(false)} />
        <GameButton label="처음부터" color="white" size="sm" onPress={restart} />
        <GameButton label="그만하고 지도로" color="white" size="sm" onPress={closeShoot} />
      </View>
    </View>
  )
}

function Result() {
  const snap = useShooter((s) => s.snap)!
  const restart = useShooter((s) => s.restart)
  const closeShoot = useGame((s) => s.closeShoot)
  const once = useRef(false)
  useEffect(() => {
    if (!once.current) playEffect('tap')
    once.current = true
  }, [])
  const mm = Math.floor(snap.seconds / 60)
  const ss = String(snap.seconds % 60).padStart(2, '0')
  return (
    <View style={styles.cover}>
      <View style={styles.box}>
        <Text style={styles.title}>쓰러졌어요</Text>
        <Text style={styles.big}>
          {mm}분 {ss}초 버팀
        </Text>
        <Text style={styles.body}>
          처치 {snap.kills} · 레벨 {snap.level}
        </Text>
        <GameButton label="다시 하기" color="yellow" size="md" onPress={restart} />
        <GameButton label="지도로" color="white" size="sm" onPress={closeShoot} />
      </View>
    </View>
  )
}

const shadow = { textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } }

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  loading: { fontFamily: FONT.button, fontSize: 18, color: '#fff', ...shadow },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(15,23,42,0.72)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  box: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 3, borderColor: INK, padding: 18, gap: 10, width: '86%', maxWidth: 380 },
  title: { fontFamily: FONT.button, fontSize: 22, color: INK, textAlign: 'center' },
  big: { fontFamily: FONT.button, fontSize: 28, color: '#dc2626', textAlign: 'center' },
  body: { fontFamily: FONT.body, fontSize: 15, color: INK, textAlign: 'center', lineHeight: 22 },
  touchRow: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  half: { flex: 1 },
  joyBase: { position: 'absolute', width: JOY_MAX * 2, height: JOY_MAX * 2, borderRadius: JOY_MAX, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.6)', alignItems: 'center', justifyContent: 'center' },
  joyKnob: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.85)', borderWidth: 2, borderColor: INK },
  joyHint: { position: 'absolute', bottom: 28, left: 0, right: 0, textAlign: 'center', fontFamily: FONT.body, fontSize: 13, color: '#fff', ...shadow },
  top: { position: 'absolute', top: 8, left: 10, right: MINI + 20, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  level: { fontFamily: FONT.button, fontSize: 20, color: '#fff', ...shadow },
  bars: { flex: 1, gap: 4 },
  barBack: { height: 16, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.5)', overflow: 'hidden', justifyContent: 'center' },
  xpBack: { height: 7 },
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  barText: { fontFamily: FONT.body, fontSize: 11, color: '#fff', textAlign: 'center' },
  stat: { fontFamily: FONT.button, fontSize: 18, color: '#fff', textAlign: 'right', ...shadow },
  statSmall: { fontFamily: FONT.body, fontSize: 12, color: '#fff', textAlign: 'right', ...shadow },
  bossBar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bossLabel: { fontFamily: FONT.button, fontSize: 14, color: '#e9d5ff', ...shadow },
  bossBanner: { position: 'absolute', top: '30%', left: 0, right: 0, alignItems: 'center' },
  bossBannerText: { fontFamily: FONT.button, fontSize: 30, color: '#c084fc', ...shadow },
  mini: { height: MINI, position: 'absolute', top: 8, right: 10, width: MINI, borderRadius: 12, overflow: 'hidden', borderWidth: 2, borderColor: 'rgba(255,255,255,0.7)' },
  miniNorth: { position: 'absolute', bottom: 2, left: 0, right: 0, textAlign: 'center', fontFamily: FONT.body, fontSize: 10, color: '#fff', ...shadow },
  slope: { position: 'absolute', bottom: 70, alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14 },
  slopeText: { fontFamily: FONT.button, fontSize: 15, color: '#fff' },
  side: { position: 'absolute', right: 10, top: MINI + 20, gap: 8 },
  round: { width: 56, height: 40, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.88)', borderWidth: 2, borderColor: INK, alignItems: 'center', justifyContent: 'center' },
  roundText: { fontFamily: FONT.button, fontSize: 13, color: INK },
  levelUp: { fontFamily: FONT.button, fontSize: 24, color: '#fde047', marginBottom: 12, ...shadow },
  cards: { flexDirection: 'row', gap: 8, width: '100%', justifyContent: 'center' },
  card: { flex: 1, maxWidth: 200, backgroundColor: '#fff', borderRadius: 16, borderWidth: 4, padding: 10, gap: 6, minHeight: 210 },
  cardKind: { alignSelf: 'flex-start', fontFamily: FONT.button, fontSize: 12, color: '#fff', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  cardName: { fontFamily: FONT.button, fontSize: 17, color: INK },
  cardLv: { fontFamily: FONT.body, fontSize: 12, color: '#64748b' },
  cardText: { fontFamily: FONT.body, fontSize: 13, color: INK, lineHeight: 18 },
  cardSyn: { fontFamily: FONT.body, fontSize: 12, color: '#7c3aed', lineHeight: 17 },
  owned: { fontFamily: FONT.body, fontSize: 12, color: '#e2e8f0', marginTop: 10, textAlign: 'center' },
})
