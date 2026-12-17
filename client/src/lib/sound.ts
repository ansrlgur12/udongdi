import AsyncStorage from '@react-native-async-storage/async-storage'
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio'
import { AppState } from 'react-native'
import { create } from 'zustand'

/**
 * BGM과 효과음. 음원은 assets/sounds (scripts/make-sounds.mjs로 만든 임시 음원, 같은 이름으로 덮어쓰면 바뀐다).
 * 켜고 끄기는 기기에 저장한다.
 */

const SOURCES = {
  bgm: require('../../assets/sounds/bgm.wav'),
  tap: require('../../assets/sounds/tap.wav'),
  result: require('../../assets/sounds/result.wav'),
  win: require('../../assets/sounds/win.wav'),
  arrive: require('../../assets/sounds/arrive.wav'),
  end: require('../../assets/sounds/end.wav'),
}

export type Effect = Exclude<keyof typeof SOURCES, 'bgm'>

const BGM_VOLUME = 0.45
const STORAGE_KEY = 'udongdi.sound.v1'

let players: Record<keyof typeof SOURCES, AudioPlayer> | null = null
let bgmWanted = false

/** 소리·진동 설정 (기기에 저장) */
interface SoundState {
  muted: boolean
  /** 진동 켜짐 (lib/haptics가 본다) */
  vibrate: boolean
  setMuted: (muted: boolean) => void
  setVibrate: (vibrate: boolean) => void
}

const save = () => {
  const { muted, vibrate } = useSound.getState()
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ muted, vibrate })).catch(() => undefined)
}

export const useSound = create<SoundState>((set) => ({
  muted: false,
  vibrate: true,
  setMuted(muted) {
    set({ muted })
    save()
    applyBgm()
  },
  setVibrate(vibrate) {
    set({ vibrate })
    save()
  },
}))

/** 로딩 화면에서 한 번. 음원을 읽어 둔다 */
export async function loadSounds() {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) ?? '{}')
    if (typeof saved.muted === 'boolean') useSound.setState({ muted: saved.muted })
    if (typeof saved.vibrate === 'boolean') useSound.setState({ vibrate: saved.vibrate })
  } catch {
    // 저장된 설정이 없거나 깨졌으면 기본값
  }
  try {
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' })
  } catch (err) {
    // 모드를 못 바꿔도 기본 모드로 소리는 난다
    console.warn('sound mode', err)
  }
  try {
    // keepAudioSessionActive: iOS는 소리 하나가 끝나면 0.1초 뒤 오디오 세션을 끄는데,
    // 그 사이 다음 효과음이 막 재생을 시작하던 참이면(아직 '재생 중'이 아니면) 그 소리까지 같이 꺼진다.
    // 게임 중에는 효과음이 연달아 나므로 세션을 켜 둔다 (mixWithOthers라 다른 앱 소리는 막지 않는다).
    players = Object.fromEntries(
      Object.entries(SOURCES).map(([k, src]) => [k, createAudioPlayer(src, { keepAudioSessionActive: true })]),
    ) as typeof players
    players!.bgm.loop = true
    players!.bgm.volume = BGM_VOLUME
    applyBgm()
  } catch (err) {
    // 소리가 안 나도 게임은 된다
    console.warn('sound', err)
  }
}

// 전화·알림·이어폰 빼기 등으로 시스템이 BGM을 멈추면 그대로 멈춰 있었다. 앱으로 돌아올 때마다 다시 맞춘다
let appState = AppState.currentState
AppState.addEventListener('change', (next) => {
  if (next === 'active' && appState !== 'active') applyBgm()
  appState = next
})

function applyBgm() {
  if (!players) return
  const bgm = players.bgm
  if (bgmWanted && !useSound.getState().muted) {
    if (!bgm.playing) bgm.play()
  } else bgm.pause()
}

/** 메뉴·기록실에서 켜고, 게임에 들어가면 끈다 */
export function setBgm(on: boolean) {
  if (bgmWanted === on) return
  bgmWanted = on
  applyBgm()
}

/**
 * 효과음은 끝까지 재생되면 끝 위치에 멈춰 있어서, 다시 낼 때 처음으로 돌려야 한다.
 * 예전에는 seekTo(0)을 기다리지 않고 바로 play()를 불렀는데, iOS는 seekTo가 비동기라 play()가 먼저 실행된다.
 * 그러면 끝 위치에서 재생을 시작해 바로 끝나고, 그 뒤에 처음으로 돌아가 멈춘다 → 한 번 걸러 한 번씩 소리가 안 났다.
 * 이제는 처음으로 돌린 다음에 재생한다.
 */
export function playEffect(effect: Effect) {
  if (!players || useSound.getState().muted) return
  const p = players[effect]
  const play = () => {
    if (!useSound.getState().muted) p.play()
  }
  p.seekTo(0).then(play, play)
}
