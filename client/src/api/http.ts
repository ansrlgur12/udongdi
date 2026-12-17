import Constants from 'expo-constants'
import { loadIdentity } from '../lib/identity'

const DEV_SERVER_PORT = 4001

function resolveBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL
  if (fromEnv) return fromEnv
  // 개발 중에는 Expo 개발 서버가 떠 있는 PC(같은 와이파이)의 IP로 접속한다
  const host = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost'
  return `http://${host}:${DEV_SERVER_PORT}`
}

export const API_BASE_URL = resolveBaseUrl()

/** 서버가 게스트 주인을 확인하는 헤더 (server/src/features/auth/account.store.ts) */
const SECRET_HEADER = 'x-player-secret'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const { secret } = await loadIdentity()
  let res: Response
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), [SECRET_HEADER]: secret } })
  } catch {
    throw new Error(`서버에 연결할 수 없습니다 (${API_BASE_URL})`)
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`)
  return json as T
}

export function getJson<T>(path: string): Promise<T> {
  return request<T>(path)
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
