import { useRef } from 'react'
import { Capabilities } from '../sections/Capabilities'
import { Architecture, Contribute, FinalCall, Integration, OpenSource, Questions, Stack } from '../sections/Closing'
import { Film } from '../sections/Film'
import { Hero } from '../sections/Hero'
import { Problem } from '../sections/Problem'
import { Product } from '../sections/Product'
import { Timeline } from '../sections/Timeline'

export function Home() {
  const video = useRef<HTMLVideoElement>(null)
  return (
    <>
      <Hero
        onWatch={() => {
          video.current?.scrollIntoView({ block: 'center' })
          void video.current?.play().catch(() => {})
        }}
      />
      <Film ref={video} />
      <Product />
      <Problem />
      <Capabilities />
      <Timeline />
      <Architecture />
      <Stack />
      <Integration />
      <OpenSource />
      <Contribute />
      <Questions />
      <FinalCall />
    </>
  )
}
