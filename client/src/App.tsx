import { useCallback, useEffect, useRef, useState } from 'react'
import { StatusBar } from 'expo-status-bar'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import type { LatLng } from '@udongdi/shared/types'
import { unproject } from '@udongdi/shared/geo'
import { RoadScene } from './map/RoadScene'
import { CameraGestures, type DragHandlers } from './map/CameraGestures'
import { createCameraRig } from './map/cameraRig'
import { createScenePicker, pickGround } from './map/scenePicker'
import { useGame } from './store/game'
import { useMapTiles } from './store/mapTiles'
import { PinPanel } from './ui/PinPanel'
import { MapPanel } from './ui/MapPanel'
import { VerifyPanel } from './ui/VerifyPanel'
import { PlayHud } from './ui/PlayHud'
import { ShooterHud } from './ui/ShooterHud'
import { usePlay } from './store/play'
import { useDefense } from './store/defense'
import { CenterPin } from './ui/CenterPin'
import { Compass } from './ui/Compass'
import { MapLoading } from './ui/MapLoading'
import { PlaceSheet } from './ui/PlaceSheet'
import { LoadingScreen } from './ui/LoadingScreen'
import { MainMenu } from './ui/MainMenu'
import { setBgm } from './lib/sound'
import { bootStep, markBootOk } from './lib/crashReport'
import { initAds } from './lib/ads'
import { useFonts } from 'expo-font'
import { FONT_FILES, FONT, NIGHT_BG } from './ui/theme'

/** 동네를 고를 때 카메라 거리 */
const PICK_VIEW_DISTANCE_M = 350
/** 동네를 고른 뒤 3D 지도 카메라 (맵이 한눈에 들어오게 조금 멀리) */
const MAP_CAMERA = { distance: 900, pitch: 0.95 }
/** 지도 검증 화면: 반경 DEFENSE_RADIUS_M(500m) 원이 다 들어오게 위에서 내려다본다 */
const VERIFY_CAMERA = { distance: 1400, pitch: 1.35 }
/** 게임 중: 캐릭터를 따라가며 주변 길목이 보이게 */
const PLAY_CAMERA = { distance: 600, pitch: 1.0 }

/**
 * 우동디 0단계 화면 흐름: 로딩 → 메뉴 → 위치 고르기(가운데 핀·검색·지금 위치) → 고른 동네의 3D 지도
 */
export default function App() {
  // 게임 글꼴(로고·버튼). 읽는 동안(아주 잠깐)은 빈 화면
  const [fontsLoaded] = useFonts(FONT_FILES)
  const [rig] = useState(createCameraRig)
  const [picker] = useState(createScenePicker)
  const status = useGame((s) => s.status)
  const screen = useGame((s) => s.screen)
  const center = useGame((s) => s.center)
  const placeSheet = useGame((s) => s.placeSheet)
  const [booted, setBooted] = useState(false)
  const inGame = booted && screen === 'game'
  const picking = inGame && status === 'pick'
  const verifying = inGame && status === 'verify'
  const playing = inGame && status === 'play'
  const shooting = inGame && status === 'shoot'
  const mapOrigin = useMapTiles((s) => s.origin)

  // 로딩 화면이 init(저장된 신원, 지도 영역, 소리)을 마치면 메뉴로
  const onBooted = useCallback(() => {
    // 여기까지 왔으면 "켜다가 꺼짐"이 아니다 (lib/crashReport)
    markBootOk()
    if (useGame.getState().screen === 'loading') useGame.getState().setScreen('menu')
    setBooted(true)
    // 광고: 동의 메시지·iOS 추적 허용 팝업을 거쳐 SDK 시작 (메뉴가 뜬 다음에)
    void initAds()
  }, [])

  useEffect(() => {
    if (fontsLoaded) bootStep('글꼴 준비 완료')
  }, [fontsLoaded])

  // BGM은 메뉴에서만
  useEffect(() => {
    setBgm(booted && screen === 'menu')
  }, [booted, screen])

  // 고르기 화면은 가까이, 동네를 고른 뒤에는 맵 전체가 보이게 멀리. 늘 맵 중심을 따라간다
  useEffect(() => {
    if (screen !== 'game') return
    if (status === 'map') {
      rig.distance = MAP_CAMERA.distance
      rig.pitch = MAP_CAMERA.pitch
    } else if (status === 'verify') {
      rig.distance = VERIFY_CAMERA.distance
      rig.pitch = VERIFY_CAMERA.pitch
    } else if (status === 'shoot') {
      // 슈팅 모드 카메라는 ShooterLayer가 잡는다
      return
    } else if (status === 'play') {
      rig.distance = PLAY_CAMERA.distance
      rig.pitch = PLAY_CAMERA.pitch
    } else {
      rig.distance = PICK_VIEW_DISTANCE_M
    }
    rig.following = true
  }, [screen, status, rig])

  // 맵 중심(지도 기준점)이 바뀌면 그곳을 가운데에 둔다 (지금 위치를 찾았을 때, 검색으로 옮겼을 때)
  useEffect(() => {
    rig.following = true
  }, [center.latLng, rig])

  // 화면 중심(카메라가 바라보는 곳)의 위경도. 월드 (x, z) → 로컬 (x, -z)
  const focusLatLng = (): LatLng => unproject({ x: rig.focus.x, y: -rig.focus.z }, useGame.getState().center.latLng)

  /** 고르는 중에 길게 누르기: 그곳으로 지도를 옮긴다 (가운데 핀이 그 자리를 가리킨다) */
  const pickAt = (x: number, y: number) => {
    const p = pickGround(picker, x, y)
    if (!p) return
    rig.following = false
    rig.focus.set(p.x, rig.focus.y, -p.y)
  }

  /** 검증 화면에서 탭: 그 자리 길에 바리게이트를 놓거나 치운다 */
  const verifyTap = (x: number, y: number) => {
    const p = pickGround(picker, x, y)
    if (p) useDefense.getState().tap(p.x, p.y)
  }

  /** 게임 중 탭: 지금 도구로 (이동·점령·바리게이트·타워·병영) */
  const playTap = (x: number, y: number) => {
    const p = pickGround(picker, x, y)
    if (p) usePlay.getState().tapGround(p.x, p.y)
  }

  /** 게임 중 바리게이트를 그릴 때: 한 손가락으로 끈 시작점→끝점이 바리게이트가 된다 (지도는 움직이지 않는다) */
  const drawFrom = useRef<{ x: number; y: number } | null>(null)
  const playDrag: DragHandlers = {
    start: (x, y) => {
      drawFrom.current = usePlay.getState().placing ? pickGround(picker, x, y) : null
      return !!drawFrom.current
    },
    move: (x, y) => {
      const a = drawFrom.current
      const b = pickGround(picker, x, y)
      if (a && b) usePlay.getState().placeDraw(a.x, a.y, b.x, b.y)
    },
    end: () => {
      drawFrom.current = null
    },
  }

  /** 가운데 핀의 "지금 위치": 지도 기준점을 휴대폰 위치로 옮긴다 */
  const locateHere = () => {
    rig.following = true
    void useGame.getState().locate()
  }

  /** 지도를 새 곳으로 옮겼을 때 주변을 다 그릴 때까지 덮는 로딩 화면 (값은 매번 새로 띄우기 위한 번호) */
  const [mapLoading, setMapLoading] = useState<number | null>(null)

  useEffect(() => {
    if (useGame.getState().screen === 'game' && mapOrigin) setMapLoading(Date.now())
  }, [mapOrigin])

  // 검색 창에서 고르면 그곳을 가까이서 보여 준다
  const onPlaceChosen = () => {
    rig.following = true
    rig.distance = PICK_VIEW_DISTANCE_M
  }

  if (!fontsLoaded) return <View style={styles.fontWait} />

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.gameArea}>
            <View style={styles.sceneWrap}>
              {/* 3D 지도는 게임 화면에서만 그린다. 메뉴에서는 멈춰 두고 메뉴가 덮는다 */}
              <RoadScene rig={rig} picker={picker} active={inGame} />
              {inGame && !shooting && <CameraGestures rig={rig} onLongPress={picking ? pickAt : undefined} onTap={verifying ? verifyTap : playing ? playTap : undefined} drag={playing ? playDrag : undefined} />}
              {/* 카카오 택시처럼 지도 한가운데 고정 핀: 지도를 움직여 핀 아래를 맵 중심으로 */}
              {picking && !placeSheet && <CenterPin rig={rig} />}
              {picking && <PlaceSheet near={focusLatLng} onChosen={onPlaceChosen} />}

              {inGame && !shooting && (
                <>
                  <Compass rig={rig} top={10} />
                  <Pressable style={[styles.roundButton, { top: 60 }]} onPress={() => (rig.following = true)}>
                    <Text style={styles.recenterText}>◎</Text>
                  </Pressable>
                </>
              )}
              {/* 아래 패널은 둥근 모서리만큼 지도 위로 올라오니 그만큼 비켜 둔다 */}
              <Text style={[styles.attribution, inGame && !playing && !shooting && styles.attributionRaised]}>© OpenStreetMap contributors</Text>
              {/* 게임 중: 상태·메뉴·조이스틱을 지도 위에 얹는다 (아래 패널 없음) */}
              {playing && <PlayHud rig={rig} />}
              {shooting && <ShooterHud />}
              {booted && screen === 'menu' && <MainMenu />}
            </View>

            {inGame && (picking ? <PinPanel onLocate={locateHere} /> : verifying ? <VerifyPanel /> : playing || shooting ? null : <MapPanel />)}
            {inGame && mapLoading !== null && <MapLoading key={mapLoading} onDone={() => setMapLoading(null)} />}
          </View>
          {/* 로딩 화면은 자기 상태바를 쓴다. 메뉴는 밤 하늘 위라 흰 글자 */}
          <StatusBar style={screen === 'game' ? 'dark' : 'light'} />
        </SafeAreaView>
        {!booted && <LoadingScreen onDone={onBooted} />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  fontWait: { flex: 1, backgroundColor: NIGHT_BG },
  gameArea: { flex: 1 },
  sceneWrap: { flex: 1 },
  roundButton: { position: 'absolute', right: 10, width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center' },
  recenterText: { fontFamily: FONT.body, fontSize: 22, color: '#2563eb' },
  attributionRaised: { bottom: 30 },
  attribution: { fontFamily: FONT.body, position: 'absolute', right: 6, bottom: 4, fontSize: 10, color: '#374151' },
})
