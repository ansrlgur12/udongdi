import type { AdRewardRequest } from '@udongdi/shared/types'

/**
 * 보상형 광고를 정말 끝까지 봤는지 확인하는 자리 (AdMob 서버 측 확인, SSV).
 *
 * 지금은 테스트 광고라서 앱이 "다 봤다"고 하면 믿는다 (그 대신 판마다 한 번, 하루 상한, 끝나고 30분 안에만).
 * AdMob 승인 뒤 조작을 막으려면:
 * 1. AdMob의 보상형 광고 단위에 SSV 콜백 URL(예: https://udongdi.kihyuk.site/ads/ssv)을 등록한다.
 * 2. 앱은 이미 광고를 요청할 때 userId = playerId, customData = {"kind":"double","rewardId":"…"} 를 보낸다
 *    (client/src/lib/ads/index.ts).
 * 3. 그 콜백을 받는 라우트를 만들어 구글 공개키(https://www.gstatic.com/admob/reward/verifier-keys.json)로
 *    서명을 확인하고, 확인된 시청(transaction_id, user_id, custom_data)을 저장한다.
 * 4. 여기서는 AD_SSV_REQUIRED=1일 때 그 저장된 시청이 있어야만 true를 돌려준다.
 */
export function adWatchVerified(_playerId: string, _req: AdRewardRequest): boolean {
  return true
}
