import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useGame } from '../store/game'
import { usePlay, PLAY_LAST_WAVE } from '../store/play'
import { useResult } from '../store/result'
import { useAdReward } from '../store/adReward'
import { afterGameEnd } from '../lib/ads'
import { playEffect } from '../lib/sound'
import { GameButton } from './GameButton'
import { BORDER, FONT, INK, LIP } from './theme'

/**
 * 판이 끝났을 때: 결과, 판 보상(연구소 돈)과 광고 2배, 동네 랭킹.
 * 화면을 떠날 때 전면 광고 (2배 광고를 봤으면 건너뛴다)
 */
export function ResultBox() {
  const result = usePlay((s) => s.result)
  const snap = usePlay((s) => s.snap)
  const { restart, quit } = usePlay()
  const closePlay = useGame((s) => s.closePlay)
  const setScreen = useGame((s) => s.setScreen)
  const center = useGame((s) => s.center)
  const { data, sending, error } = useResult()
  const { watching, doubled, error: adError } = useAdReward()
  const [watched, setWatched] = useState(false)

  useEffect(() => {
    if (!result) return
    const game = usePlay.getState().game
    const seconds = game ? game.state.tick / 10 : 0
    void useResult.getState().send(result, center.latLng, seconds)
    playEffect(result.won ? 'win' : 'end')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.at])

  if (!result || !snap) return null
  const rewardId = data?.reward.rewardId ?? null
  const extra = rewardId ? doubled[rewardId] : undefined
  const leave = (then: () => void) => afterGameEnd(then, { watchedRewarded: watched })

  const title = result.won
    ? `${PLAY_LAST_WAVE}웨이브 방어 성공!`
    : snap.playerHp <= 0
      ? '캐릭터가 쓰러졌어요'
      : '본진이 무너졌어요'

  return (
    <View style={styles.box}>
      <Text style={[styles.title, { color: result.won ? '#16a34a' : '#dc2626' }]}>{title}</Text>
      <Text style={styles.body}>
        {result.mode === 'wave' ? '웨이브 모드' : '인피니티 모드'} · {result.waves}웨이브 막음 · 처치 {result.kills}
      </Text>

      <View style={styles.card}>
        {sending ? (
          <View style={styles.row}>
            <ActivityIndicator color={INK} />
            <Text style={styles.body}>보상을 받는 중…</Text>
          </View>
        ) : error ? (
          <Text style={styles.error}>{error}</Text>
        ) : data ? (
          <>
            <Text style={styles.reward}>연구소 돈 +{data.reward.coins + (extra ?? 0)}</Text>
            {data.region ? (
              <Text style={styles.body}>
                {data.region} {result.mode === 'wave' ? '웨이브' : '인피니티'} 랭킹 {data.board?.me ? `${data.board.me.rank}위 / ${data.board.players}명` : ''}
                {data.newBest ? ' · 새 최고 기록!' : ''}
              </Text>
            ) : null}
          </>
        ) : null}
        {rewardId && extra === undefined && (
          <GameButton
            label={watching ? '광고 준비 중…' : '광고 보고 2배 받기'}
            color="green"
            size="sm"
            onPress={async () => {
              if (watching) return
              const ok = await useAdReward.getState().doubleClear(rewardId)
              if (ok) setWatched(true)
            }}
          />
        )}
        {adError ? <Text style={styles.error}>{adError}</Text> : null}
      </View>

      <GameButton label="같은 동네에서 다시 하기" color="yellow" size="md" onPress={() => (playEffect('tap'), leave(restart))} />
      <View style={styles.row}>
        <GameButton style={styles.grow} label="지도로" color="white" size="sm" onPress={() => (playEffect('tap'), leave(closePlay))} />
        <GameButton
          style={styles.grow}
          label="메뉴로"
          color="navy"
          size="sm"
          onPress={() => (playEffect('tap'), leave(() => (closePlay(), quit(), setScreen('menu'))))}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { width: '86%', maxWidth: 380, gap: 10, padding: 16, borderRadius: 22, borderWidth: BORDER, borderBottomWidth: LIP, borderColor: INK, backgroundColor: '#ffffff' },
  title: { fontFamily: FONT.button, fontSize: 22, textAlign: 'center' },
  body: { fontFamily: FONT.body, fontSize: 14, color: INK, textAlign: 'center' },
  card: { gap: 8, padding: 12, borderRadius: 16, backgroundColor: '#fff7d6', borderWidth: 2, borderColor: INK },
  reward: { fontFamily: FONT.button, fontSize: 20, color: INK, textAlign: 'center' },
  error: { fontFamily: FONT.body, fontSize: 13, color: '#dc2626', textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  grow: { flex: 1 },
})
