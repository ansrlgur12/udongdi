import { Image, StyleSheet, useWindowDimensions } from 'react-native'

const SOURCE = require('../../assets/main/title.png')
/** 그림 비율 (1200×640) */
const ASPECT = 1200 / 640
/** 태블릿에서 너무 커지지 않게 */
const MAX_WIDTH = 460

/** 우동디 타이틀 로고 (메뉴·로딩 화면) */
export function TitleLogo() {
  const { width } = useWindowDimensions()
  const w = Math.min(width - 32, MAX_WIDTH)
  return (
    <Image
      source={SOURCE}
      style={[styles.logo, { width: w, height: w / ASPECT }]}
      resizeMode="contain"
      accessibilityLabel="우동디: 우리동네디펜스"
    />
  )
}

const styles = StyleSheet.create({
  logo: { alignSelf: 'center' },
})
