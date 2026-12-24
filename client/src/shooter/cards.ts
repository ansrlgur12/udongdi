/**
 * 슈팅 모드 카드: 레벨이 오를 때 3장 중 하나를 골라 나를 강화한다.
 * 무기(자동으로 쏜다)와 유틸(능력치) 두 종류, 각각 최대 4가지까지 갖고 한 장마다 5레벨까지.
 * 정해진 무기와 유틸을 같이 가지면 시너지가 켜진다.
 */

export type WeaponId = 'pistol' | 'shotgun' | 'umbrella' | 'firework' | 'static'
export type UtilId = 'shoes' | 'magazine' | 'vitamin' | 'lens' | 'pierce' | 'speaker'
export type CardId = WeaponId | UtilId

export const MAX_LEVEL = 5
export const MAX_WEAPONS = 4
export const MAX_UTILS = 4

export interface CardInfo {
  id: CardId
  kind: 'weapon' | 'util'
  name: string
  /** 레벨 lv(1~5)일 때 설명 */
  text: (lv: number) => string
  /** 화면 색 */
  color: string
}

export const CARDS: Record<CardId, CardInfo> = {
  pistol: { id: 'pistol', kind: 'weapon', name: '비비탄 권총', color: '#60a5fa', text: (lv) => `조준한 쪽으로 자동 사격 · 공격력 ${pistolDamage(lv)}${lv >= 3 ? ' · 두 발씩' : ''}` },
  shotgun: { id: 'shotgun', kind: 'weapon', name: '장난감 산탄총', color: '#f59e0b', text: (lv) => `앞쪽 부채꼴로 ${4 + lv}알 · 알마다 ${4 + lv * 2}` },
  umbrella: { id: 'umbrella', kind: 'weapon', name: '회전 우산', color: '#a78bfa', text: (lv) => `내 주위를 도는 우산 ${1 + Math.ceil(lv / 2)}개 · 닿으면 ${6 + lv * 3}` },
  firework: { id: 'firework', kind: 'weapon', name: '폭죽', color: '#f472b6', text: (lv) => `가까운 적에게 날아가 터진다 · 반경 ${(3 + lv * 0.4).toFixed(1)}m · ${14 + lv * 8}` },
  static: { id: 'static', kind: 'weapon', name: '정전기', color: '#22d3ee', text: (lv) => `가까운 적에게 번개, ${2 + lv}마리까지 튄다 · ${8 + lv * 4}` },
  shoes: { id: 'shoes', kind: 'util', name: '새 운동화', color: '#34d399', text: (lv) => `이동 속도 +${lv * 10}%` },
  magazine: { id: 'magazine', kind: 'util', name: '큰 탄창', color: '#fbbf24', text: (lv) => `모든 무기 공격 속도 +${lv * 8}%` },
  vitamin: { id: 'vitamin', kind: 'util', name: '비타민', color: '#fb923c', text: (lv) => `최대 체력 +${lv * 20} · 초당 ${(lv * 0.5).toFixed(1)} 회복` },
  lens: { id: 'lens', kind: 'util', name: '돋보기', color: '#f87171', text: (lv) => `모든 공격력 +${lv * 10}%` },
  pierce: { id: 'pierce', kind: 'util', name: '관통탄', color: '#94a3b8', text: (lv) => `권총·산탄이 ${Math.min(3, lv)}마리 더 뚫고 지나간다` },
  speaker: { id: 'speaker', kind: 'util', name: '확성기', color: '#c084fc', text: (lv) => `폭발·우산·번개 범위 +${lv * 15}%` },
}

export function pistolDamage(lv: number) {
  return Math.round(10 * (1 + (lv - 1) * 0.25))
}

export interface Synergy {
  id: string
  name: string
  a: WeaponId
  b: UtilId
  text: string
}

/** 무기 + 유틸 짝이 다 있으면 켜진다 */
export const SYNERGIES: Synergy[] = [
  { id: 'ap', name: '철갑탄', a: 'pistol', b: 'pierce', text: '권총 공격력 +30%, 한 마리 더 관통' },
  { id: 'run', name: '질주 사격', a: 'shotgun', b: 'shoes', text: '움직이는 동안 산탄 장전 30% 빠르게' },
  { id: 'storm', name: '태풍 우산', a: 'umbrella', b: 'speaker', text: '우산 2개 더, 도는 반경 +30%' },
  { id: 'big', name: '대형 폭죽', a: 'firework', b: 'lens', text: '폭발 반경 +50%, 폭죽 공격력 +30%' },
  { id: 'over', name: '과충전', a: 'static', b: 'magazine', text: '번개가 3마리 더 튄다' },
  { id: 'jog', name: '아침 조깅', a: 'shotgun', b: 'vitamin', text: '움직이는 동안 회복 2배' },
]

export type Loadout = Partial<Record<CardId, number>>

export function hasSynergy(load: Loadout, id: string): boolean {
  const s = SYNERGIES.find((x) => x.id === id)
  return !!s && !!load[s.a] && !!load[s.b]
}

/** 이 카드를 고르면 새로 켜지는 시너지 */
export function synergiesUnlockedBy(load: Loadout, card: CardId): Synergy[] {
  if (load[card]) return []
  return SYNERGIES.filter((s) => (s.a === card && load[s.b]) || (s.b === card && load[s.a]))
}

export interface Offer {
  card: CardId | 'snack'
  /** 고르면 될 레벨 */
  level: number
}

/** 레벨업 카드 3장. 가진 것 올리기 + 새 무기·유틸 (자리가 남으면). 고를 게 없으면 간식(회복) */
export function drawOffers(load: Loadout, rnd: () => number): Offer[] {
  const weapons = (Object.keys(CARDS) as CardId[]).filter((c) => CARDS[c].kind === 'weapon' && load[c])
  const utils = (Object.keys(CARDS) as CardId[]).filter((c) => CARDS[c].kind === 'util' && load[c])
  const pool: Offer[] = []
  for (const c of Object.keys(CARDS) as CardId[]) {
    const lv = load[c] ?? 0
    if (lv >= MAX_LEVEL) continue
    if (lv === 0) {
      if (CARDS[c].kind === 'weapon' && weapons.length >= MAX_WEAPONS) continue
      if (CARDS[c].kind === 'util' && utils.length >= MAX_UTILS) continue
    }
    pool.push({ card: c, level: lv + 1 })
  }
  // 시너지를 켜는 카드는 조금 더 자주 나온다
  const weight = (o: Offer) => (o.card !== 'snack' && synergiesUnlockedBy(load, o.card).length > 0 ? 2 : 1)
  const out: Offer[] = []
  while (out.length < 3 && pool.length > 0) {
    const total = pool.reduce((s, o) => s + weight(o), 0)
    let r = rnd() * total
    let k = 0
    for (; k < pool.length - 1; k++) {
      r -= weight(pool[k])
      if (r <= 0) break
    }
    out.push(pool.splice(k, 1)[0])
  }
  while (out.length < 3) out.push({ card: 'snack', level: 1 })
  return out
}
