import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import { Platform } from 'react-native'

/**
 * 앱이 죽었을 때 원인을 남겨 두었다가, 다음에 켤 때 보여 준다 (PC에 연결할 수 없는 폰에서 원인을 보려고).
 *
 * 1. 자바스크립트 치명 오류: 전역 오류 처리기를 바꿔 끼워서, 앱이 꺼지기 전에 메시지와 스택을 저장한다.
 * 2. 네이티브 오류(3D·소리 같은 기기 쪽 코드)는 자바스크립트로 못 잡는다. 대신 켜는 동안 "지금 어느 단계인지"를
 *    저장해 두고, 준비를 끝까지 마치면 "정상 시작"으로 표시한다. 다음에 켰을 때 정상 시작 표시가 없으면
 *    마지막으로 남은 단계에서 꺼진 것이다.
 *
 * index.ts에서 가장 먼저 불러온다. 불러오는 순간 설치된다 (다른 모듈을 불러오다 죽어도 잡히게).
 */

const ERROR_KEY = 'udongdi.crash.lastError.v1'
const BOOT_KEY = 'udongdi.crash.boot.v1'
/** 저장할 스택 길이 (화면에 보여 줄 만큼만) */
const STACK_CHARS = 1500
/** 앱이 꺼지기 전에 저장을 기다리는 최대 시간 */
const SAVE_WAIT_MS = 1500

interface SavedError {
  at: string
  message: string
  stack: string
  /** 그때 어느 단계였는지 */
  step: string
}

interface BootRecord {
  startedAt: string
  /** 지나온 단계 (마지막이 꺼지기 직전) */
  steps: string[]
  ok: boolean
}

export interface CrashReport {
  /** 화면에 보여 주고 공유할 글 */
  text: string
}

type Handler = (error: unknown, isFatal?: boolean) => void
interface ErrorUtilsLike {
  getGlobalHandler(): Handler
  setGlobalHandler(handler: Handler): void
}

let boot: BootRecord = { startedAt: new Date().toISOString(), steps: [], ok: true }
/** 이번에 켜기 전에 저장돼 있던 기록 (install 때 한 번 읽는다) */
let previous: Promise<{ error: SavedError | null; boot: BootRecord | null }> | null = null
let installed = false

const parse = <T>(raw: string | null): T | null => {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

const withTimeout = (p: Promise<unknown>, ms: number) =>
  Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, ms))])

// 지난 기록을 다 읽은 뒤에 쓴다 (읽기 전에 이번 실행 기록으로 덮어쓰지 않게)
const saveBoot = () => {
  const snapshot = JSON.stringify(boot)
  return (previous ?? Promise.resolve())
    .then(() => AsyncStorage.setItem(BOOT_KEY, snapshot))
    .catch(() => undefined)
}

/** 켜는 동안 지금 어느 단계인지 남긴다. 정상 시작 뒤에는 아무것도 안 한다 */
export function bootStep(step: string) {
  if (!installed || boot.ok) return
  boot.steps.push(`${elapsed()} ${step}`)
  void saveBoot()
}

/** 로딩 화면을 마치고 메뉴에 왔을 때 한 번. 이제부터는 "켜다가 꺼짐"으로 치지 않는다 */
export function markBootOk() {
  if (!installed || boot.ok) return
  bootStep('정상 시작')
  boot.ok = true
  void saveBoot()
}

const started = Date.now()
const elapsed = () => `+${((Date.now() - started) / 1000).toFixed(1)}s`

function describe(error: unknown): { message: string; stack: string } {
  if (error instanceof Error) {
    return { message: `${error.name}: ${error.message}`, stack: (error.stack ?? '').slice(0, STACK_CHARS) }
  }
  return { message: String(error), stack: '' }
}

/** 앱 시작 때 한 번 (이 파일 맨 아래에서 부른다. index.ts가 이 파일을 가장 먼저 불러온다) */
export function installCrashReporter() {
  if (installed) return
  installed = true

  // 지난번 기록을 먼저 읽어 둔다 (이번 실행 기록으로 덮어쓰기 전에)
  previous = Promise.all([AsyncStorage.getItem(ERROR_KEY), AsyncStorage.getItem(BOOT_KEY)])
    .then(([e, b]) => ({ error: parse<SavedError>(e), boot: parse<BootRecord>(b) }))
    .catch(() => ({ error: null, boot: null }))

  boot = { startedAt: new Date().toISOString(), steps: [], ok: false }
  bootStep('앱 시작')

  const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils
  if (!errorUtils) return
  const original = errorUtils.getGlobalHandler()
  let handling = false
  errorUtils.setGlobalHandler((error, isFatal) => {
    if (!isFatal || handling) return original(error, isFatal)
    handling = true
    const saved: SavedError = {
      at: new Date().toISOString(),
      ...describe(error),
      step: boot.steps[boot.steps.length - 1] ?? '(기록 없음)',
    }
    // 앱이 꺼지기 전에 저장을 마치도록 잠깐 기다렸다가 원래 처리기(앱 종료)를 부른다
    void withTimeout(AsyncStorage.setItem(ERROR_KEY, JSON.stringify(saved)), SAVE_WAIT_MS).then(() => original(error, isFatal))
  })
}

function deviceLine(): string {
  const c = Platform.constants as Record<string, unknown>
  const parts = [
    `${Platform.OS} ${c.Release ?? Platform.Version}`,
    Platform.OS === 'android' ? `API ${Platform.Version}` : null,
    c.Brand && c.Model ? `${c.Brand} ${c.Model}` : null,
    `앱 ${Constants.expoConfig?.version ?? '?'}`,
  ]
  return parts.filter(Boolean).join(' · ')
}

/**
 * 지난번 실행이 비정상으로 끝났으면 그 내용 (없으면 null). 시작 화면에서 한 번 부른다.
 * 자바스크립트 오류가 있으면 그것을, 없고 준비를 못 마쳤으면 마지막 단계를 보여 준다.
 */
export async function takePreviousCrash(): Promise<CrashReport | null> {
  if (!previous) return null
  const { error, boot: last } = await previous
  const lines: string[] = []
  if (error) {
    lines.push('지난번에 앱이 오류로 꺼졌어요.', '', `때: ${error.at}`, `단계: ${error.step}`, '', error.message)
    if (error.stack) lines.push('', error.stack)
  } else if (last && !last.ok) {
    lines.push(
      '지난번에 앱이 준비를 마치기 전에 꺼졌어요.',
      '자바스크립트 오류는 없었어요. 기기 쪽(네이티브) 오류이거나, 로딩 중에 앱을 직접 닫았을 수 있어요.',
      '',
      `때: ${last.startedAt}`,
      '지나온 단계 (마지막 줄이 꺼지기 직전):',
      ...last.steps.slice(-15),
    )
  } else {
    return null
  }
  lines.push('', `기기: ${deviceLine()}`)
  return { text: lines.join('\n') }
}

/** 보여 준 기록을 지운다 */
export async function clearPreviousCrash() {
  previous = Promise.resolve({ error: null, boot: null })
  await AsyncStorage.removeItem(ERROR_KEY).catch(() => undefined)
}

// index.ts가 이 파일을 가장 먼저 불러오므로, 여기서 바로 설치한다
installCrashReporter()
