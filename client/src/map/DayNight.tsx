import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber/native'
import { Color, Fog, type AmbientLight, type DirectionalLight } from 'three'
import { useGame } from '../store/game'
import { GAME_START_HOUR, kstHour, setNight, skyAt } from './daylight'

/** 목표 하늘로 따라가는 빠르기 (화면이 바뀔 때 휙 바뀌지 않게) */
const EASE_PER_S = 1.5

/**
 * 하늘색·안개·빛·밤 불빛을 시각에 맞춘다.
 * 메뉴는 지금 한국 시각, 게임 화면은 아침. 우동디의 밤 분위기는 8단계에서 붙인다.
 */
export function DayNight() {
  const scene = useThree((s) => s.scene)
  const ambient = useRef<AmbientLight>(null)
  const sun = useRef<DirectionalLight>(null)
  const night = useRef(0)
  const first = useRef(true)
  /** 매 프레임 쓰는 목표 하늘 (새로 만들지 않고 고쳐 쓴다) */
  const sky = useRef(skyAt(GAME_START_HOUR))

  useEffect(() => {
    const sky = skyAt(kstHour())
    scene.background = sky.sky.clone()
    scene.fog = new Fog(sky.sky.clone(), 600, 1800)
  }, [scene])

  useFrame((_, delta) => {
    const hour = useGame.getState().screen !== 'game' ? kstHour() : GAME_START_HOUR
    const target = skyAt(hour, sky.current)
    const k = first.current ? 1 : 1 - Math.exp(-delta * EASE_PER_S)
    first.current = false

    ;(scene.background as Color).lerp(target.sky, k)
    scene.fog?.color.lerp(target.sky, k)
    if (ambient.current) {
      ambient.current.intensity += (target.ambient - ambient.current.intensity) * k
      ambient.current.color.lerp(target.ambientColor, k)
    }
    if (sun.current) {
      sun.current.intensity += (target.sun - sun.current.intensity) * k
      sun.current.color.lerp(target.sunColor, k)
      // 해가 동쪽에서 떠서 서쪽으로 진다 (밤에는 높이 뜬 달빛)
      const angle = ((hour - 6) / 12) * Math.PI
      const up = Math.sin(angle)
      sun.current.position.set(up > 0 ? Math.cos(angle) * 260 : 80, up > 0 ? 120 + up * 220 : 300, 180)
    }
    night.current += (target.night - night.current) * k
    setNight(night.current)
  })

  return (
    <>
      <ambientLight ref={ambient} intensity={0.9} />
      <directionalLight ref={sun} position={[120, 300, 180]} intensity={1.1} />
    </>
  )
}
