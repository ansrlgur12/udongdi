import { AppState, Platform } from 'react-native'
import { isRunningInExpoGo } from 'expo'
import { GAME_END_INTERSTITIAL } from '@udongdi/shared/config'
import { adUnitId } from './units'

/**
 * 광고 (Google AdMob, react-native-google-mobile-ads).
 *
 * - 보상형: 결과 화면 "광고 보고 2배", 미션 "광고 1번 보기". 끝까지 봤는지는 서버가 코인을 줄 때 다시 확인한다
 *   (지금은 앱의 말을 믿고, AdMob 승인 뒤 SSV를 붙일 자리는 server/src/features/profile/ad-verify.ts).
 * - 전면: 한 판이 끝나고 결과 화면을 떠날 때 (GAME_END_INTERSTITIAL).
 * - 광고 단위 ID는 ./units.ts 한곳. 지금은 구글 테스트 광고.
 * - Expo Go·웹에서는 모듈을 불러오지도 않는다 (네이티브 코드가 있어 EAS 빌드에서만 동작한다).
 *
 * 처음 시작할 때 동의 메시지(UMP, 유럽 등) → iOS 추적 허용(ATT) 팝업 → 광고 SDK 시작 순서를 지킨다.
 */

type AdsModule = typeof import('react-native-google-mobile-ads')
type FullscreenAd = import('react-native-google-mobile-ads').InterstitialAd

/** 광고를 불러오는 데 이보다 오래 걸리면 포기한다 */
const LOAD_TIMEOUT_MS = 15_000

let mod: AdsModule | null | undefined

function load(): AdsModule | null {
  if (mod !== undefined) return mod
  if (Platform.OS === 'web' || isRunningInExpoGo()) return (mod = null)
  try {
    mod = require('react-native-google-mobile-ads') as AdsModule
  } catch (err) {
    console.warn('광고 모듈을 불러오지 못했어요', err)
    mod = null
  }
  return mod
}

/** 이 빌드에서 광고를 띄울 수 있는지 (Expo Go면 false). 버튼을 보일지 정할 때 */
export function adsAvailable(): boolean {
  return load() !== null
}

/** 화면이 앞에 나올 때까지 기다린다 (ATT 팝업은 앱이 active일 때만 뜬다) */
function whenActive(): Promise<void> {
  if (AppState.currentState === 'active') return Promise.resolve()
  return new Promise((resolve) => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return
      sub.remove()
      resolve()
    })
  })
}

/** iOS 추적 허용(ATT). 한 번 답하면 다시 묻지 않는다. 거부해도 광고는 나온다 (맞춤 광고만 아님) */
async function askTracking() {
  try {
    const tracking = require('expo-tracking-transparency') as typeof import('expo-tracking-transparency')
    if (!tracking.isAvailable()) return
    const { status } = await tracking.getTrackingPermissionsAsync()
    if (status === 'undetermined') {
      await whenActive()
      await tracking.requestTrackingPermissionsAsync()
    }
  } catch (err) {
    console.warn('추적 허용 확인 실패', err)
  }
}

let ready: Promise<boolean> | null = null

/** 동의 → 추적 허용 → SDK 시작. 앱이 메뉴에 들어오면 한 번 부른다. 광고를 쓸 수 있으면 true */
export function initAds(): Promise<boolean> {
  if (ready) return ready
  const attempt = (async () => {
    const M = load()
    if (!M) return false
    let consentFailed = false
    try {
      // 동의가 필요한 지역이면 AdMob에서 만든 동의 메시지를 띄운다 (메시지를 만들기 전에는 아무것도 안 뜬다)
      await M.AdsConsent.gatherConsent()
    } catch (err) {
      // AdMob 계정·메시지가 아직 없으면(테스트 광고 단계) 여기서 실패한다. 그래도 테스트 광고는 띄운다
      consentFailed = true
      console.warn('광고 동의 확인 실패', err)
    }
    if (Platform.OS === 'ios') await askTracking()
    try {
      if (!consentFailed) {
        const info = await M.AdsConsent.getConsentInfo()
        if (!info.canRequestAds) return false
      }
      await M.default().initialize()
      preloadInterstitial()
      return true
    } catch (err) {
      console.warn('광고 SDK 시작 실패', err)
      return false
    }
  })()
  ready = attempt
  // 실패는 기억하지 않는다: 다음에 광고 버튼을 누르면 다시 시작해 본다
  void attempt.then((ok) => {
    if (!ok && ready === attempt) ready = null
  })
  return attempt
}

/**
 * 보상형 광고 결과.
 * - earned: 끝까지 봐서 보상을 받을 수 있다
 * - closed: 광고는 떴지만 끝까지 보기 전에 닫았다
 * - not-ready: 동의·SDK 시작이 안 돼서 광고를 요청하지 못했다
 * - timeout: 정해진 시간 안에 광고가 오지 않았다
 * - load-failed: 광고를 불러오지 못했다 (reason: no-fill = 보여 줄 광고 없음, network-error 등)
 * - show-failed: 불러온 광고를 띄우지 못했다
 */
export type RewardedResult =
  | { status: 'earned' }
  | { status: 'closed' }
  | { status: 'not-ready' }
  | { status: 'timeout' }
  | { status: 'load-failed' | 'show-failed'; reason: string }

/** 광고 오류에서 짧은 이유를 꺼낸다 (react-native-google-mobile-ads: reason = 'no-fill', code = 'googleMobileAds/no-fill') */
function errorReason(err: unknown): string {
  const e = err as { reason?: string; code?: string } | undefined
  if (e?.reason) return e.reason
  if (e?.code) return e.code.replace(/^googleMobileAds\//, '').replace(/^error-code-/, '')
  return 'unknown'
}

/** 광고를 닫은 뒤 보상 알림이 늦게 오는 경우를 기다리는 시간 */
const REWARD_GRACE_MS = 800

/**
 * 보상형 광고를 불러와 바로 보여 준다. 끝까지 봐서 보상을 받을 수 있으면 { status: 'earned' }.
 * 실패하면 왜 실패했는지 돌려준다 (화면에 다른 문구를 보이려고).
 * ssv는 AdMob이 서버로 보내는 확인(SSV)에 실린다: userId = playerId, customData = 무엇을 위한 시청인지
 */
export async function watchRewarded(ssv: { userId: string; customData: string }): Promise<RewardedResult> {
  if (!(await initAds())) return { status: 'not-ready' }
  const M = load()!
  const unitId = adUnitId('rewarded')
  const ad = M.RewardedAd.createForAdRequest(unitId, { serverSideVerificationOptions: ssv })
  return new Promise<RewardedResult>((resolve) => {
    let earned = false
    let shown = false
    let done = false
    let grace: ReturnType<typeof setTimeout> | undefined
    const finish = (result: RewardedResult) => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(grace)
      if (result.status !== 'earned') console.warn('보상형 광고 실패', unitId, result)
      try {
        ad.destroy()
      } catch {
        // 이미 정리됨
      }
      resolve(result)
    }
    const timer = setTimeout(() => finish({ status: 'timeout' }), LOAD_TIMEOUT_MS)
    ad.addAdEventListener(M.RewardedAdEventType.LOADED, () => {
      clearTimeout(timer)
      shown = true
      ad.show().catch((err: unknown) => finish({ status: 'show-failed', reason: errorReason(err) }))
    })
    ad.addAdEventListener(M.RewardedAdEventType.EARNED_REWARD, () => {
      earned = true
      // 닫힌 뒤에 보상 알림이 왔으면 바로 끝낸다
      if (grace) finish({ status: 'earned' })
    })
    ad.addAdEventListener(M.AdEventType.CLOSED, () => {
      if (earned) return finish({ status: 'earned' })
      // 기기에 따라 닫힘이 보상보다 먼저 올 수 있어 잠깐 기다린다
      grace = setTimeout(() => finish(earned ? { status: 'earned' } : { status: 'closed' }), REWARD_GRACE_MS)
    })
    ad.addAdEventListener(M.AdEventType.ERROR, (err: unknown) =>
      finish({ status: shown ? 'show-failed' : 'load-failed', reason: errorReason(err) }),
    )
    ad.load()
  })
}

let interstitial: FullscreenAd | null = null
let lastInterstitialAt = 0
let gamesEnded = 0

/** 전면 광고는 미리 불러 둔다 (결과 화면을 떠날 때 기다리지 않게) */
function preloadInterstitial() {
  const M = load()
  if (!M || interstitial) return
  const ad = M.InterstitialAd.createForAdRequest(adUnitId('interstitial'))
  ad.addAdEventListener(M.AdEventType.ERROR, () => {
    // 불러오기 실패: 다음 판이 끝날 때 다시 시도
    if (interstitial === ad) interstitial = null
    ad.destroy()
  })
  interstitial = ad
  ad.load()
}

/**
 * 한 판이 끝나고 결과 화면을 떠날 때. 광고가 준비됐으면 보여 주고 닫힌 뒤에 then을 부른다.
 * 준비가 안 됐거나, 이 판에 보상형 광고를 봤거나, 앞 광고와 너무 가까우면 바로 then.
 */
export async function afterGameEnd(then: () => void, opts: { watchedRewarded: boolean }) {
  gamesEnded++
  const M = load()
  const ad = interstitial
  const due =
    !opts.watchedRewarded &&
    gamesEnded % Math.max(1, GAME_END_INTERSTITIAL.everyGames) === 0 &&
    Date.now() - lastInterstitialAt >= GAME_END_INTERSTITIAL.minIntervalMs
  if (!M || !ad || !ad.loaded || !due) {
    then()
    preloadInterstitial()
    return
  }
  interstitial = null
  let done = false
  const finish = () => {
    if (done) return
    done = true
    try {
      ad.destroy()
    } catch {
      // 이미 정리됨
    }
    then()
    preloadInterstitial()
  }
  ad.addAdEventListener(M.AdEventType.CLOSED, finish)
  ad.addAdEventListener(M.AdEventType.ERROR, finish)
  lastInterstitialAt = Date.now()
  ad.show().catch(finish)
}
