import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { NodeId } from '@udongdi/shared/types'
import { DATA_DIR } from '../../common/paths'

/**
 * 주차장 안 길 (OSM service=parking_aisle·drive-through, 또는 주차장 윤곽 안 service 길).
 * 몬스터가 주차장 통로를 따라 돌면 마트에 못 닿는 것처럼 보여서 막기용 길에서 뺀다.
 * scripts/build-shops.ts가 PC에서 만들어 server/seed로 올린다. 파일은 [a, b, a, b, ...] OSM 노드 id 쌍
 */
export const OSM_PARKING_NAME = 'osm-parking.json.gz'
const SEED = path.resolve(import.meta.dirname, '../../../seed', OSM_PARKING_NAME)

/** 작은 id → 큰 id들 */
let pairs: Map<number, number[]> | null | undefined

async function load(): Promise<Map<number, number[]> | null> {
  if (pairs !== undefined) return pairs
  pairs = null
  for (const file of [path.join(DATA_DIR, OSM_PARKING_NAME), SEED]) {
    try {
      const flat = JSON.parse(gunzipSync(await readFile(file)).toString('utf8')) as number[]
      const m = new Map<number, number[]>()
      for (let i = 0; i < flat.length; i += 2) {
        const lo = Math.min(flat[i], flat[i + 1])
        const hi = Math.max(flat[i], flat[i + 1])
        const list = m.get(lo)
        if (list) list.push(hi)
        else m.set(lo, [hi])
      }
      pairs = m
      break
    } catch {
      // 다음 후보
    }
  }
  return pairs
}

/** 주차장 안 service 길 토막을 뺀다. 파일이 없으면 null (아무것도 안 뺌) */
export async function dropParking<T extends [NodeId, NodeId, string]>(segments: T[]): Promise<{ kept: T[]; dropped: number } | null> {
  const m = await load()
  if (!m) return null
  const kept: T[] = []
  let dropped = 0
  for (const s of segments) {
    if (s[2] === 'service' && m.get(Math.min(s[0], s[1]))?.includes(Math.max(s[0], s[1]))) dropped++
    else kept.push(s)
  }
  return { kept, dropped }
}
