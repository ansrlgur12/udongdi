import { describe, expect, it } from 'vitest'
import { classifyKakao, classifyOsm, classifySbiz } from './stores'
import { attachBuilding, ringArea, sizeByBuilding } from './defense.service'

describe('가게 나누기 (편의점/마트)', () => {
  it('카카오', () => {
    expect(classifyKakao({ category_group_code: 'CS2', category_name: '가정,생활 > 편의점 > GS25' })).toBe('small')
    expect(classifyKakao({ category_group_code: 'MT1', category_name: '가정,생활 > 대형마트 > 이마트' })).toBe('mid')
    expect(classifyKakao({ category_group_code: '', category_name: '가정,생활 > 슈퍼마켓' })).toBe('mid')
    // 이름에 마트가 들어 있어도 가게가 아니면 뺀다
    expect(classifyKakao({ category_group_code: '', category_name: '가정,생활 > 생활용품점 > 휴대폰마트' })).toBeNull()
  })

  it('상가정보', () => {
    const c = (category: string, industry: string, name: string) => classifySbiz({ category, industry, name })
    expect(c('편의점', '체인화 편의점', 'GS25 상암점')).toBe('small')
    expect(c('슈퍼마켓', '슈퍼마켓', '이마트24 상암점')).toBe('small')
    expect(c('대형마트', '대형 종합 소매업', '하나로마트')).toBe('mid')
    expect(c('슈퍼마켓', '슈퍼마켓', '케이마트')).toBe('mid')
    expect(c('휴대폰 소매업', '통신기기 소매업', '휴대폰마트')).toBeNull()
    expect(c('슈퍼마켓', '기타 음ㆍ식료품 위주 종합 소매업', '행복슈퍼')).toBe('mid')
    expect(c('편의점', '슈퍼마켓', 'CU')).toBe('small')
    // 무인 아이스크림·과자 할인점, 엉뚱한 업종
    expect(c('슈퍼마켓', '빵류; 과자류 및 당류 소매업', '아이스크림할인점')).toBeNull()
    expect(c('편의점', '섬유; 의복; 신발 및 가죽제품 중개업', 'OO')).toBeNull()
    expect(c('편의점', '한식 일반 음식점업', 'OO')).toBeNull()
  })

  it('OSM', () => {
    expect(classifyOsm({ shop: 'convenience' })).toBe('small')
    expect(classifyOsm({ shop: 'supermarket', name: '이마트24 OO점' })).toBe('small')
    expect(classifyOsm({ shop: 'supermarket', name: '홈플러스 강서점' })).toBe('mid')
    expect(classifyOsm({ shop: 'wholesale' })).toBe('mid')
    expect(classifyOsm({ shop: 'bakery' })).toBeNull()
  })
})

describe('대형마트는 건물 넓이로', () => {
  const sq = (w: number) => ({ height: 10, ring: [0, 0, w, 0, w, w, 0, w] })
  it('넓이', () => expect(ringArea(sq(60).ring)).toBe(3600))
  it('마트는 3,000㎡ 이상 건물이면 대형마트, 아니면 마트', () => {
    expect(sizeByBuilding('mid', sq(60))).toBe('big')
    expect(sizeByBuilding('mid', sq(40))).toBe('mid')
    expect(sizeByBuilding('mid', null)).toBe('mid')
  })
  it('편의점은 큰 건물에 있어도 편의점', () => expect(sizeByBuilding('small', sq(100))).toBe('small'))
})

describe('가게를 건물에 붙이기', () => {
  const box = (x: number, y: number, w: number, height = 10) => {
    const ring = [x, y, x + w, y, x + w, y + w, x, y + w]
    return { height, ring, minX: x, minY: y, maxX: x + w, maxY: y + w }
  }
  const buildings = [box(0, 0, 20, 12), box(100, 0, 20, 30)]

  it('가게 점이 들어 있는 건물', () => {
    expect(attachBuilding(buildings, { x: 10, y: 10 })?.height).toBe(12)
  })
  it('밖이면 30m 안의 가장 가까운 건물', () => {
    expect(attachBuilding(buildings, { x: 90, y: 10 })?.height).toBe(30)
  })
  it('가까운 건물이 없으면 null', () => {
    expect(attachBuilding(buildings, { x: 60, y: 200 })).toBeNull()
  })
})
