import AsyncStorage from '@react-native-async-storage/async-storage'

/**
 * 계정 없이 쓰는 게스트 신원. 기기에 저장해 두고 다시 접속할 때 같은 사람으로 알아보게 한다.
 * - playerId: 남에게 보여도 되는 id. 연구소 돈·출석·미션이 모두 이 id에 묶인다
 * - secret: 이 기기만 아는 비밀키. 서버는 처음 받은 비밀키를 이 id에 묶고, 그다음부터는 같은 비밀키만 받는다
 *   (남의 id를 알아도 그 사람 코인을 못 쓰게). 출시 후 계정 연결도 이 비밀키로 주인을 확인한다
 *   (deploy/ACCOUNT-LINKING.md)
 *
 * 앱 저장소(AsyncStorage)는 이 앱만 읽을 수 있는 곳이다. 계정 연결을 붙일 때 expo-secure-store로 옮기는 안은 문서 참고.
 */
const KEY = 'udongdi.identity.v1'

export interface Identity {
  playerId: string
  secret: string
  nickname: string
}

/** 무작위 문자열. 기기가 암호용 난수를 주면 그것을, 없으면 Math.random을 쓴다 */
function randomHex(bytes: number) {
  const buf = new Uint8Array(bytes)
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(buf)
  else for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

function newId() {
  // 충돌만 안 나면 되는 식별자 (남에게 보여도 된다)
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
}

function newSecret() {
  return `s_${Date.now().toString(36)}${randomHex(24)}`
}

let cached: Promise<Identity> | null = null

async function persist(identity: Identity) {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(identity))
  } catch {
    // 저장 실패는 무시 (다음 실행 때 새 신원)
  }
}

async function readIdentity(): Promise<Identity> {
  let saved: Partial<Identity> | null = null
  try {
    const raw = await AsyncStorage.getItem(KEY)
    if (raw) saved = JSON.parse(raw) as Partial<Identity>
  } catch {
    // 저장소를 못 읽어도 이번 실행 동안은 새 신원으로 진행한다
  }
  if (saved?.playerId) {
    const identity: Identity = {
      playerId: saved.playerId,
      secret: saved.secret ?? newSecret(),
      nickname: saved.nickname ?? '',
    }
    // 예전 앱이 만든 신원: 비밀키를 서버에 보내기 전에 먼저 저장해 둔다 (보내고 못 저장하면 내 id를 잃는다)
    if (!saved.secret) await persist(identity)
    return identity
  }
  const fresh: Identity = { playerId: newId(), secret: newSecret(), nickname: '' }
  await persist(fresh)
  return fresh
}

/** 한 번만 읽는다 (동시에 불려도 새 id가 두 번 만들어지지 않게) */
export function loadIdentity(): Promise<Identity> {
  cached ??= readIdentity()
  return cached
}

export async function saveIdentity(patch: Partial<Omit<Identity, 'playerId' | 'secret'>>) {
  const next = { ...(await loadIdentity()), ...patch }
  cached = Promise.resolve(next)
  await persist(next)
  return next
}
