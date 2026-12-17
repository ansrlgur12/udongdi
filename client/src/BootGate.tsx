import { useEffect, useState, type ComponentType } from 'react'
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native'
import { bootStep, clearPreviousCrash, takePreviousCrash, type CrashReport } from './lib/crashReport'

/**
 * 앱의 맨 바깥. 지난번에 앱이 비정상으로 꺼졌으면 그 내용을 먼저 보여 주고, 아니면 바로 게임(App)을 연다.
 *
 * App은 여기서 필요할 때 불러온다. App을 불러오다(모듈을 읽다가) 죽는 경우에도 이 화면은 뜨게 하려고.
 * 이 화면은 기본 글꼴·기본 부품만 쓴다 (게임 글꼴이나 3D를 쓰지 않는다).
 */
export default function BootGate() {
  const [report, setReport] = useState<CrashReport | null | undefined>(undefined)
  const [App, setApp] = useState<ComponentType | null>(null)

  useEffect(() => {
    let cancelled = false
    takePreviousCrash()
      .catch(() => null)
      .then((r) => !cancelled && setReport(r))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (report !== null || App) return
    bootStep('게임 코드 불러오는 중')
    const loaded = (require('./App') as typeof import('./App')).default
    bootStep('게임 화면 그리는 중')
    setApp(() => loaded)
  }, [report, App])

  if (App) return <App />
  if (!report) return <View style={styles.wait} />

  const share = () => {
    Share.share({ message: report.text }).catch(() => undefined)
  }
  const proceed = () => {
    void clearPreviousCrash()
    setReport(null)
  }

  return (
    <View style={styles.root}>
      <Text style={styles.title}>앱이 지난번에 비정상으로 꺼졌어요</Text>
      <Text style={styles.hint}>이 화면을 캡처하거나 [보내기]로 개발자에게 보내 주세요.</Text>
      <ScrollView style={styles.box} contentContainerStyle={styles.boxInner}>
        <Text style={styles.report} selectable>
          {report.text}
        </Text>
      </ScrollView>
      <View style={styles.buttons}>
        <Pressable style={[styles.button, styles.secondary]} onPress={share}>
          <Text style={[styles.buttonText, styles.secondaryText]}>보내기</Text>
        </Pressable>
        <Pressable style={styles.button} onPress={proceed}>
          <Text style={styles.buttonText}>지우고 계속</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wait: { flex: 1, backgroundColor: '#141a33' },
  root: { flex: 1, backgroundColor: '#fff', paddingHorizontal: 18, paddingTop: 56, paddingBottom: 28, gap: 10 },
  title: { fontSize: 20, fontWeight: '700', color: '#1b2559' },
  hint: { fontSize: 14, color: '#4b5563' },
  box: { flex: 1, borderWidth: 1, borderColor: '#d1d5db', borderRadius: 10, backgroundColor: '#f9fafb' },
  boxInner: { padding: 12 },
  report: { fontSize: 12, lineHeight: 17, color: '#111827', fontFamily: 'monospace' },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, height: 48, borderRadius: 12, backgroundColor: '#1f99fc', alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '700', color: '#fff' },
  secondary: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: '#1f99fc' },
  secondaryText: { color: '#1f99fc' },
})
