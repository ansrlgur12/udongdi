import { Image, type ImageSourcePropType, StyleSheet, View, type ViewStyle } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { NIGHT_BG } from './theme'

/** 메뉴·로딩 화면의 밤 동네 그림 배경. 아래쪽(버튼·팁 자리)은 남색으로 어둡게 덮어 글자가 잘 보이게 한다 */
export function SceneBackdrop({ source, style }: { source: ImageSourcePropType; style?: ViewStyle }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.bg, style]} pointerEvents="none">
      <Image source={source} style={StyleSheet.absoluteFill} resizeMode="cover" />
      <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 1 1">
        <Defs>
          <LinearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={NIGHT_BG} stopOpacity={0.15} />
            <Stop offset="0.55" stopColor={NIGHT_BG} stopOpacity={0.1} />
            <Stop offset="1" stopColor={NIGHT_BG} stopOpacity={0.75} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="1" height="1" fill="url(#scrim)" />
      </Svg>
    </View>
  )
}

const styles = StyleSheet.create({
  bg: { backgroundColor: NIGHT_BG },
})
