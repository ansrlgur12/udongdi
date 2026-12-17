import { StyleSheet, View, useWindowDimensions } from 'react-native'
import { NIGHT_BG } from './theme'

/**
 * 전체 화면(지도 로딩 등)의 배경. 화면 맨 바깥(SafeAreaView 밖, 또는 absoluteFill)에 둔다.
 * 배경 그림이 오기 전까지는 밤 하늘 단색 (docs/IMAGES.md)
 */
export function ScreenBackdrop() {
  const { width, height } = useWindowDimensions()
  return <View style={[styles.box, { width, height }]} pointerEvents="none" />
}

const styles = StyleSheet.create({
  box: { position: 'absolute', top: 0, left: 0, backgroundColor: NIGHT_BG },
})
