import { readFileSync } from 'node:fs'
import path from 'node:path'
import express from 'express'
import cors from 'cors'
import { mapRouter } from './features/map/map.routes'
import { placeRouter } from './features/place/place.routes'
import { profileRouter } from './features/profile/profile.routes'
import { errorHandler } from './common/error-handler'

const PORT = Number(process.env.PORT ?? 4001)
/** 출시 서버에서는 127.0.0.1로 두고 nginx(HTTPS)를 거쳐서만 받는다. 개발 중에는 같은 와이파이의 휴대폰이 붙도록 전부 */
const HOST = process.env.HOST ?? '0.0.0.0'
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173'

const app = express()
app.use(cors({ origin: CLIENT_ORIGIN }))
app.use(express.json())

app.get('/health', (_req, res) => {
  res.json({ ok: true })
})

/**
 * 앱스토어에 적는 정적 페이지: 개인정보처리방침(/privacy)과 지원(/support).
 * 문의 이메일은 git에 두지 않고 .env의 CONTACT_EMAIL로 채운다
 */
function servePage(route: string, file: string) {
  const html = readFileSync(path.resolve(import.meta.dirname, '../public', file), 'utf8')
  app.get(route, (_req, res) => {
    const contact = process.env.CONTACT_EMAIL ?? ''
    const escaped = contact.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
    res.type('html').send(html.replaceAll('{{CONTACT_EMAIL}}', escaped ? `<a href="mailto:${escaped}">${escaped}</a>` : '(준비 중)'))
  })
}
servePage('/privacy', 'privacy.html')
servePage('/support', 'support.html')

/** AdMob 광고 판매자 확인 (App Store 마케팅 URL 도메인의 루트에서 찾는다). 요청마다 파일을 읽어서 바꿔도 재시작이 필요 없다 */
app.get('/app-ads.txt', (_req, res) => {
  res.type('text/plain').sendFile(path.resolve(import.meta.dirname, '../public/app-ads.txt'))
})

app.use('/map', mapRouter)
app.use('/places', placeRouter)
app.use('/profile', profileRouter)
app.use(errorHandler)

app.listen(PORT, HOST, () => {
  console.log(`server listening on ${HOST}:${PORT}`)
})
