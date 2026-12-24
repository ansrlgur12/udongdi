import { Router } from 'express'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { SceneryTile } from '@udongdi/shared/types'
import { DATA_DIR } from '../../common/paths'
import { gunzipSync, gzipSync } from 'node:zlib'
import { z } from 'zod'
import { getRegion, inRegion, readTileGz } from './tile-store'
import { parseTileKey } from '@udongdi/shared/geo'
import { HttpError } from '../../common/http-error'
import { terrainTile } from './terrain'
import { checkSpot } from '../road/area'
import { defenseMap } from '../defense/defense.service'

export const mapRouter = Router()

/**
 * 지도 응답은 휴대폰이 저장해 두되 쓸 때마다 서버에 바뀌었는지 묻게 한다 (ETag로 안 바뀌었으면 304).
 * 타일을 다시 만들면 바로 새 타일이 보이게 (예전처럼 하루 동안 옛 타일을 쓰지 않게)
 */
const CACHE = 'no-cache'

const layerSchema = z.enum(['roads', 'scenery'])

/** 미리 만든 지도 타일. 파일이 이미 gzip이라 그대로 보낸다. 데이터가 없는 칸은 204.
 * 풍경 타일은 kinds=1이면 건물 종류(아파트·상가 등)를 붙여 보낸다 (building-kinds 파일이 있을 때) */
mapRouter.get('/tiles/:key/:layer', async (req, res) => {
  const layer = layerSchema.parse(req.params.layer)
  const gz = layer === 'scenery' && req.query.kinds === '1' ? await sceneryWithKinds(req.params.key) : await readTileGz(req.params.key, layer)
  if (!gz) {
    res.status(204).end()
    return
  }
  res.set('Cache-Control', CACHE)
  res.type('application/json')
  if (req.acceptsEncodings('gzip')) {
    res.set('Content-Encoding', 'gzip').send(gz)
  } else {
    res.send(gunzipSync(gz))
  }
})

/** 건물 종류를 붙인 풍경 타일 (최근 것만 메모리에) */
const kindCache = new Map<string, Buffer | null>()
const KIND_CACHE_SIZE = 300

async function sceneryWithKinds(key: string): Promise<Buffer | null> {
  const hit = kindCache.get(key)
  if (hit !== undefined) return hit
  const gz = await readTileGz(key, 'scenery')
  let out = gz
  if (gz) {
    const [row, col] = parseTileKey(key)
    let kinds: Record<string, number> | null = null
    try {
      kinds = JSON.parse(gunzipSync(await readFile(path.join(DATA_DIR, 'building-kinds', String(row), `${col}.json.gz`))).toString('utf8')) as Record<string, number>
    } catch {
      kinds = null
    }
    if (kinds) {
      const tile = JSON.parse(gunzipSync(gz).toString('utf8')) as SceneryTile
      tile.kinds = tile.buildings.map(([, flat]) => kinds![`${flat[0]},${flat[1]}`] ?? 0)
      out = gzipSync(JSON.stringify(tile))
    }
  }
  kindCache.set(key, out)
  if (kindCache.size > KIND_CACHE_SIZE) kindCache.delete(kindCache.keys().next().value!)
  return out
}

/** 타일 한 칸의 땅 높이 격자. 처음이면 고도 데이터를 받아 만든다 */
mapRouter.get('/terrain/:key', async (req, res) => {
  const [row, col] = parseTileKey(req.params.key)
  if (!(await inRegion(row, col))) throw new HttpError(404, '대한민국 밖은 지도를 보여 주지 않습니다')
  // smooth=1: 고르게 다듬은 높이 (새 앱). 없으면 예전 그대로
  const tile = await terrainTile(req.params.key, req.query.smooth === '1')
  res.set('Cache-Control', CACHE)
  res.json(tile)
})

const latLngSchema = z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) })

/** 맵 중심으로 고른 곳 확인: 가장 가까운 (본토와 이어진) 길. 없으면 { road: null, reason } */
mapRouter.get('/snap', async (req, res) => {
  const at = latLngSchema.parse(req.query)
  res.json(await checkSpot(at))
})

/** 지도를 보여 주고 다닐 수 있는 대한민국 영역. 예전 타일이라 정보가 없으면 null */
mapRouter.get('/region', async (_req, res) => {
  res.set('Cache-Control', CACHE)
  res.json(await getRegion())
})

/**
 * 1단계 지도 검증: 맵 중심 반경 안의 막기용 도로 그래프와 가게 (DefenseMap). 수백 KB라 gzip으로 보낸다
 */
mapRouter.get('/defense', async (req, res) => {
  const at = latLngSchema.parse(req.query)
  // kakao=0: 게임 화면 (카카오 결과는 저장할 수 없어 게임에 안 쓴다. 검증 화면만 비교용으로 부른다)
  const body = JSON.stringify(await defenseMap(at, { kakao: req.query.kakao !== '0' }))
  res.type('application/json')
  if (req.acceptsEncodings('gzip')) res.set('Content-Encoding', 'gzip').send(gzipSync(body))
  else res.send(body)
})
