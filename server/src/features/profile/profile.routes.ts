import { Router, type Request } from 'express'
import { z } from 'zod'
import { accounts, SECRET_HEADER, secretOf } from '../auth/account.store'
import { profiles } from './profile.store'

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

