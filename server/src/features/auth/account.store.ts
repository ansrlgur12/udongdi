import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../common/http-error'
import { DATA_DIR } from '../../common/paths'

/** 나중에 붙일 로그인 제공자 */
export type AuthProvider = 'apple' | 'google' | 'kakao'

interface PlayerRow {
  secret_hash: string | null
}

/** 마지막 접속 시각은 이 간격보다 자주 쓰지 않는다 */
const SEEN_WRITE_MS = 60 * 60 * 1000

const hash = (secret: string) => createHash('sha256').update(secret).digest()

/**
 * 플레이어 신원. 코인·옷장·미션·기록은 모두 player_id 하나에 묶여 있고, 이 표가 그 id의 주인을 확인한다.
 *
 * - player_id: 남에게 보여도 되는 id (방에서 다른 사람에게 보인다)
 * - secret_hash: 앱만 아는 비밀키의 해시. 처음 받은 비밀키를 묶고, 그다음부터는 같은 비밀키만 받는다
 * - account_links: 출시 후 구글·애플·카카오 계정을 이 id에 묶는 자리 (deploy/ACCOUNT-LINKING.md)
 */
export class AccountStore {
  private readonly db: DatabaseSync
  private readonly seenAt = new Map<string, number>()

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS players (
        player_id TEXT PRIMARY KEY,
        secret_hash TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_links (
        provider TEXT NOT NULL,
        external_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        linked_at INTEGER NOT NULL,
        PRIMARY KEY (provider, external_id)
      );
      CREATE INDEX IF NOT EXISTS account_links_player ON account_links (player_id);
    `)
  }

  /**
   * 이 요청이 정말 playerId의 주인인지 확인한다. 아니면 401.
   * 비밀키가 아직 묶이지 않은 id(옛 앱, 처음 보는 id)는 받아 주고, 비밀키가 오면 그때 묶는다.
   */
  verify(playerId: string, secret: string | undefined, now = Date.now()): void {
    const row = this.db.prepare('SELECT secret_hash FROM players WHERE player_id = ?').get(playerId) as PlayerRow | undefined
    const given = secret ? hash(secret) : null
    if (!row) {
      this.db
        .prepare('INSERT INTO players (player_id, secret_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?)')
        .run(playerId, given?.toString('hex') ?? null, now, now)
      this.seenAt.set(playerId, now)
      return
    }
    if (row.secret_hash) {
      const saved = Buffer.from(row.secret_hash, 'hex')
      if (!given || !timingSafeEqual(saved, given)) throw new HttpError(401, '이 기기의 게스트 정보가 맞지 않아요')
    } else if (given) {
      // 먼저 온 쪽이 이기도록, 그 사이 다른 요청이 묶었으면 덮어쓰지 않는다
      const changed = this.db.prepare('UPDATE players SET secret_hash = ? WHERE player_id = ? AND secret_hash IS NULL').run(given.toString('hex'), playerId)
      if (changed.changes === 0) return this.verify(playerId, secret, now)
    }
    if (now - (this.seenAt.get(playerId) ?? 0) >= SEEN_WRITE_MS) {
      this.db.prepare('UPDATE players SET last_seen_at = ? WHERE player_id = ?').run(now, playerId)
      this.seenAt.set(playerId, now)
    }
  }

  /** 비밀키가 묶여 있는지 (계정 연결은 묶인 id에만 허용할 것) */
  hasSecret(playerId: string): boolean {
    const row = this.db.prepare('SELECT secret_hash FROM players WHERE player_id = ?').get(playerId) as PlayerRow | undefined
    return !!row?.secret_hash
  }

  /** 로그인한 계정에 묶인 player_id. 없으면 null */
  linkedPlayer(provider: AuthProvider, externalId: string): string | null {
    const row = this.db.prepare('SELECT player_id FROM account_links WHERE provider = ? AND external_id = ?').get(provider, externalId) as
      | { player_id: string }
      | undefined
    return row?.player_id ?? null
  }

  /** 계정을 player_id에 묶는다. 이미 다른 id에 묶인 계정이면 409 (합치기는 따로, 문서 참고) */
  link(provider: AuthProvider, externalId: string, playerId: string, now = Date.now()) {
    const current = this.linkedPlayer(provider, externalId)
    if (current === playerId) return
    if (current) throw new HttpError(409, '이미 다른 게스트에 연결된 계정이에요')
    this.db.prepare('INSERT INTO account_links (provider, external_id, player_id, linked_at) VALUES (?, ?, ?, ?)').run(provider, externalId, playerId, now)
  }

  /** 이 player_id에 묶인 계정들 */
  links(playerId: string): Array<{ provider: AuthProvider; linkedAt: number }> {
    const rows = this.db.prepare('SELECT provider, linked_at FROM account_links WHERE player_id = ? ORDER BY linked_at').all(playerId) as Array<{
      provider: AuthProvider
      linked_at: number
    }>
    return rows.map((r) => ({ provider: r.provider, linkedAt: r.linked_at }))
  }
}

let store: AccountStore | null = null

/** 서버 전체가 쓰는 신원 저장소 (기록·프로필과 같은 파일) */
export function accounts() {
  store ??= new AccountStore(process.env.RECORDS_DB ?? resolve(DATA_DIR, 'records.db'))
  return store
}

/** 앱이 비밀키를 보내는 HTTP 헤더 */
export const SECRET_HEADER = 'x-player-secret'

/** 헤더·소켓에서 받은 값이 비밀키 모양인지 (아니면 없는 것으로) */
export function secretOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length >= 32 && value.length <= 128 ? value : undefined
}
