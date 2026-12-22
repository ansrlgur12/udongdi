import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { LatLng, RankBoard } from '@udongdi/shared/types'
import { DATA_DIR } from '../../common/paths'

type Mode = 'wave' | 'infinity'

/**
 * 동네(행정동) 랭킹: 동네·모드마다 플레이어의 최고 기록(버틴 웨이브) 하나씩.
 * 위치 → 동네 이름은 약 100m 격자로 저장해 두고 다시 쓴다 (Nominatim은 초당 1건)
 */
export class RankStore {
  private readonly db: DatabaseSync

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rank_regions (
        cell TEXT PRIMARY KEY,
        region TEXT
      );
      CREATE TABLE IF NOT EXISTS rank_records (
        region TEXT NOT NULL,
        mode TEXT NOT NULL,
        player_id TEXT NOT NULL,
        waves INTEGER NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (region, mode, player_id)
      );
      CREATE INDEX IF NOT EXISTS rank_records_board ON rank_records (region, mode, waves DESC, at ASC);
    `)
  }

  private static cell(at: LatLng) {
    return `${Math.round(at.lat * 1000)}:${Math.round(at.lng * 1000)}`
  }

  /** 저장해 둔 동네 이름 (없으면 undefined, 못 찾은 곳이면 null) */
  cachedRegion(at: LatLng): string | null | undefined {
    const r = this.db.prepare('SELECT region FROM rank_regions WHERE cell = ?').get(RankStore.cell(at)) as { region: string | null } | undefined
    return r ? r.region : undefined
  }

  saveRegion(at: LatLng, region: string | null) {
    this.db.prepare('INSERT OR REPLACE INTO rank_regions (cell, region) VALUES (?, ?)').run(RankStore.cell(at), region)
  }

  /** 기록을 넣는다 (더 좋을 때만). 새 최고 기록이면 true */
  record(region: string, mode: Mode, playerId: string, waves: number, now = Date.now()): boolean {
    const old = this.db.prepare('SELECT waves FROM rank_records WHERE region = ? AND mode = ? AND player_id = ?').get(region, mode, playerId) as
      | { waves: number }
      | undefined
    if (old && old.waves >= waves) return false
    this.db.prepare('INSERT OR REPLACE INTO rank_records (region, mode, player_id, waves, at) VALUES (?, ?, ?, ?, ?)').run(region, mode, playerId, waves, now)
    return true
  }

  board(region: string, mode: Mode, playerId: string, limit = 20): RankBoard {
    const top = this.db
      .prepare('SELECT player_id, waves FROM rank_records WHERE region = ? AND mode = ? ORDER BY waves DESC, at ASC LIMIT ?')
      .all(region, mode, limit) as Array<{ player_id: string; waves: number }>
    const mine = this.db.prepare('SELECT waves, at FROM rank_records WHERE region = ? AND mode = ? AND player_id = ?').get(region, mode, playerId) as
      | { waves: number; at: number }
      | undefined
    let me: RankBoard['me'] = null
    if (mine) {
      const ahead = this.db
        .prepare('SELECT COUNT(*) AS n FROM rank_records WHERE region = ? AND mode = ? AND (waves > ? OR (waves = ? AND at < ?))')
        .get(region, mode, mine.waves, mine.waves, mine.at) as { n: number }
      me = { rank: ahead.n + 1, waves: mine.waves }
    }
    const players = (this.db.prepare('SELECT COUNT(*) AS n FROM rank_records WHERE region = ? AND mode = ?').get(region, mode) as { n: number }).n
    return {
      region,
      mode,
      players,
      top: top.map((r, i) => ({ rank: i + 1, name: guestName(r.player_id), waves: r.waves, me: r.player_id === playerId })),
      me,
    }
  }
}

/** 남에게 보이는 이름: 게스트 id에서 만든 번호 (id 자체는 보이지 않게) */
export function guestName(playerId: string): string {
  let h = 2166136261
  for (let i = 0; i < playerId.length; i++) {
    h ^= playerId.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `동네 지킴이 #${((h >>> 0) % 9000) + 1000}`
}

let store: RankStore | null = null

export function ranks() {
  store ??= new RankStore(process.env.RECORDS_DB ?? resolve(DATA_DIR, 'records.db'))
  return store
}
