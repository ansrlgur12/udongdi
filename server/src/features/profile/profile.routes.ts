import { Router, type Request } from 'express'
import { z } from 'zod'
import { accounts, SECRET_HEADER, secretOf } from '../auth/account.store'
import { GAME_REWARD } from '@udongdi/shared/config'
import { SIM } from '@udongdi/shared/sim'
import type { FinishResult } from '@udongdi/shared/types'
import { profiles } from './profile.store'
import { lookupRegion } from '../rank/region'
import { ranks } from '../rank/rank.store'

export const profileRouter = Router()

// 게스트 id는 남에게 보여도 되는 값이고, 주인 확인은 비밀키 헤더로 한다 (account.store.ts)
const playerId = z.string().min(8).max(64)

/** 요청한 앱이 그 게스트의 주인인지 확인하고 id를 돌려준다 */
function owner(req: Request, id: string) {
  accounts().verify(id, secretOf(req.get(SECRET_HEADER)))
  return id
}
/** 지갑·출석·미션 */
profileRouter.get('/', (req, res) => {
  const q = z.object({ playerId }).parse(req.query)
  res.json(profiles().view(owner(req, q.playerId)))
})

/** 오늘 출석 보상 받기 */
profileRouter.post('/attend', (req, res) => {
  const b = z.object({ playerId }).parse(req.body)
  res.json(profiles().attend(owner(req, b.playerId)))
})

/** 다 한 미션의 보상 받기 */
profileRouter.post('/claim', (req, res) => {
  const b = z.object({ playerId, missionId: z.string().min(1).max(40) }).parse(req.body)
  res.json(profiles().claim(owner(req, b.playerId), b.missionId))
})

/** 보상형 광고를 끝까지 봤을 때: 그 판 보상 2배(double) 또는 미션용 시청(watch) */
profileRouter.post('/ad-reward', (req, res) => {
  const b = z
    .object({
      playerId,
      request: z.discriminatedUnion('kind', [z.object({ kind: z.literal('double'), rewardId: z.string().uuid() }), z.object({ kind: z.literal('watch') })]),
    })
    .parse(req.body)
  res.json(profiles().adReward(owner(req, b.playerId), b.request))
})


/** 연구소 한 단계 올리기 */
profileRouter.post('/lab', (req, res) => {
  const b = z.object({ playerId, item: z.string().min(1).max(20) }).parse(req.body)
  res.json(profiles().buyLab(owner(req, b.playerId), b.item))
})

/** 동네 랭킹 동네 이름: 저장해 둔 것, 없으면 Nominatim에서 (못 찾으면 null) */
export async function regionOf(at: { lat: number; lng: number }): Promise<string | null> {
  const cached = ranks().cachedRegion(at)
  if (cached !== undefined) return cached
  const region = await lookupRegion(at).catch(() => undefined)
  // 연결 실패는 저장하지 않고 다음에 다시 찾는다
  if (region !== undefined) ranks().saveRegion(at, region)
  return region ?? null
}

/**
 * 한 판이 끝났다: 판 보상(막은 웨이브당 10, 20웨이브를 다 막으면 +100), 미션(끝낸 판·시간), 동네 랭킹.
 * 지금은 앱이 보낸 기록을 믿는다 (명령 기록으로 다시 돌려 확인하는 건 나중에)
 */
profileRouter.post('/finish', async (req, res) => {
  const b = z
    .object({
      playerId,
      mode: z.enum(['wave', 'infinity']),
      waves: z.number().int().min(0).max(999),
      won: z.boolean(),
      seconds: z.number().min(0).max(24 * 3600),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .parse(req.body)
  const id = owner(req, b.playerId)
  const waves = b.mode === 'wave' ? Math.min(b.waves, SIM.waveModeWaves) : b.waves
  const won = b.mode === 'wave' && b.won && waves >= SIM.waveModeWaves
  const coins = waves * GAME_REWARD.perWave + (won ? GAME_REWARD.clearBonus : 0)
  const reward = profiles().finishGame(id, coins, Date.now(), Math.floor(b.seconds / 60))
  const region = await regionOf({ lat: b.lat, lng: b.lng })
  const newBest = region !== null && waves > 0 && ranks().record(region, b.mode, id, waves)
  const out: FinishResult = { reward, profile: profiles().view(id), region, newBest, board: region ? ranks().board(region, b.mode, id) : null }
  res.json(out)
})

/** 동네 랭킹 보기: 그 위치의 동네, 모드별 */
profileRouter.get('/rank', async (req, res) => {
  const q = z
    .object({ playerId, mode: z.enum(['wave', 'infinity']), lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) })
    .parse(req.query)
  const id = owner(req, q.playerId)
  const region = await regionOf({ lat: q.lat, lng: q.lng })
  res.json({ region, board: region ? ranks().board(region, q.mode, id) : null })
})
