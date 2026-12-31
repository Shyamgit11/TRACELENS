import { X } from 'lucide-react'
import { useRef } from 'react'
import { Capabilities } from '../sections/Capabilities'
import { Architecture, Contribute, FinalCall, Integration, OpenSource, Questions, Stack } from '../sections/Closing'
import { Hero } from '../sections/Hero'
import { Problem } from '../sections/Problem'
import { Product } from '../sections/Product'
import { Timeline } from '../sections/Timeline'

export function Home() {
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  return (
    <>
      <Hero
        onWatch={() => {
          dialog.current?.showModal()
          void video.current?.play().catch(() => {})
        }}
      />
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
      <dialog ref={dialog} aria-label="Product demo" onClose={() => video.current?.pause()} className="m-auto w-[min(72rem,calc(100vw-1.5rem))] rounded-[10px] border border-line bg-page p-0 text-ink backdrop:bg-black/80">
        <div className="flex items-center justify-between py-1 pr-1 pl-4 text-[15px]">
          Product demo, recorded with simulated telemetry
          <button type="button" aria-label="Close" className="grid size-11 place-items-center text-soft hover:text-ink" onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <video ref={video} controls muted playsInline preload="none" poster="media/demo.webp" className="block aspect-video w-full bg-black">
          <source src="media/demo.mp4" type="video/mp4" />
          Your browser cannot play this video.
        </video>
      </dialog>
    </>
  )
}
