import { describe, expect, it } from 'vitest'
import { classifyKakao, classifyOsm, classifySbiz } from './stores'
import { attachBuilding } from './defense.service'

describe('가게 크기 나누기', () => {
  it('카카오: 편의점 / 대형마트 / 슈퍼마켓', () => {
    expect(classifyKakao({ category_group_code: 'CS2', category_name: '가정,생활 > 편의점 > GS25' })).toBe('small')
    expect(classifyKakao({ category_group_code: 'MT1', category_name: '가정,생활 > 대형마트 > 이마트' })).toBe('big')
    expect(classifyKakao({ category_group_code: 'MT1', category_name: '가정,생활 > 슈퍼마켓 > 이마트에브리데이' })).toBe('mid')
    // "마트" 검색으로 나온 동네 마트
    expect(classifyKakao({ category_group_code: '', category_name: '가정,생활 > 슈퍼마켓' })).toBe('mid')
    // 이름에 마트가 들어 있어도 가게가 아니면 뺀다
    expect(classifyKakao({ category_group_code: '', category_name: '가정,생활 > 생활용품점 > 휴대폰마트' })).toBeNull()
  })

  it('상가정보: 업종 이름과 상호로 가른다', () => {
    const c = (category: string, industry: string, name: string) => classifySbiz({ category, industry, name })
    expect(c('편의점', '체인화 편의점', 'GS25 상암점')).toBe('small')
    expect(c('슈퍼마켓', '슈퍼마켓', '이마트24 상암점')).toBe('small')
    expect(c('대형마트', '대형 종합 소매업', '하나로마트')).toBe('big')
    expect(c('슈퍼마켓', '슈퍼마켓', '이마트 월계점')).toBe('big')
    expect(c('슈퍼마켓', '슈퍼마켓', '이마트에브리데이')).toBe('mid')
    expect(c('슈퍼마켓', '슈퍼마켓', '케이마트')).toBe('mid')
    expect(c('휴대폰 소매업', '통신기기 소매업', '휴대폰마트')).toBeNull()
  })

  it('OSM: 넓이나 이름으로 대형마트를 가른다', () => {
    expect(classifyOsm({ shop: 'convenience' }, 0)).toBe('small')
    expect(classifyOsm({ shop: 'supermarket', name: '행복마트' }, 400)).toBe('mid')
    expect(classifyOsm({ shop: 'supermarket', name: '어느 마트' }, 5000)).toBe('big')
    expect(classifyOsm({ shop: 'supermarket', name: '홈플러스 강서점' }, 0)).toBe('big')
    expect(classifyOsm({ shop: 'supermarket', name: '홈플러스 익스프레스' }, 0)).toBe('mid')
    expect(classifyOsm({ shop: 'supermarket', name: '농협하나로마트 OO점' }, 600)).toBe('mid')
    expect(classifyOsm({ shop: 'supermarket', name: '농협하나로마트 OO점' }, 8000)).toBe('big')
    expect(classifyOsm({ shop: 'supermarket', name: '이마트24 OO점' }, 0)).toBe('small')
    expect(classifyOsm({ shop: 'supermarket', name: '이마트 OO점' }, 0)).toBe('big')
    expect(classifyOsm({ shop: 'supermarket', name: '오케이마트' }, 500)).toBe('mid')
    expect(classifyOsm({ shop: 'supermarket', name: '스카이마트' }, 500)).toBe('mid')
    expect(classifyOsm({ shop: 'bakery' }, 0)).toBeNull()
  })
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
