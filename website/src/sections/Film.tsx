import type { Ref } from 'react'
import narration from '../../../video/narration.json'

/** The film explains the product aloud. Its words are also here as text. */
export function Film({ ref }: { ref: Ref<HTMLVideoElement> }) {
  return (
    <section id="film" className="pt-12 pb-20 md:pb-28 lg:pt-0">
      <div className="wrap">
        <h2 className="sr-only">The film</h2>
        <video ref={ref} controls playsInline preload="none" poster="media/film.webp" width={1920} height={1080} aria-label="TraceLens explained in 98 seconds" className="block aspect-video h-auto w-full border border-line bg-page">
          <source src="media/film.mp4" type="video/mp4" />
          <track kind="captions" src="media/film.vtt" srcLang="en" label="English" />
          Your browser cannot play this video.
        </video>
        <div className="mt-3 text-[15px] text-soft">
          <p>98 seconds, with sound. The running application, with simulated telemetry. The voice is generated.</p>
          <details className="mt-1">
            <summary className="py-2 text-link">Read what it says</summary>
            <div className="max-w-[42rem] space-y-3 pt-2 pb-4">
              {narration.map(([name, text]) => (
                <p key={name}>{text}</p>
              ))}
            </div>
          </details>
        </div>
      </div>
    </section>
  )
}
