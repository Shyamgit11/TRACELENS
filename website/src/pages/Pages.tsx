import { ArchitectureMap } from '../components/ArchitectureMap'

export interface Doc {
  slug: string
  title: string
  html: string
}

export function DocPage({ doc, docs }: { doc: Doc; docs: { slug: string; title: string }[] }) {
  return (
    <div className="wrap grid gap-10 py-12 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-16 lg:py-16">
      <nav aria-label="Documentation" className="lg:sticky lg:top-24 lg:self-start">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[15px] lg:block lg:space-y-1">
          {docs.map((d) => (
            <li key={d.slug}>
              <a href={`${d.slug}.html`} aria-current={d.slug === doc.slug ? 'page' : undefined} className="inline-block py-1.5 text-soft transition-colors hover:text-ink aria-[current=page]:text-ink">
                {d.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {/* Rendered at build time from Markdown files in this repository. */}
      <article className="prose min-w-0" dangerouslySetInnerHTML={{ __html: doc.html }} />
    </div>
  )
}

export function ArchitecturePage({ html }: { html: string }) {
  return (
    <>
      <div className="wrap pt-16 pb-20 md:pt-24">
        <h1 className="text-[clamp(2.3rem,1.6rem+2.8vw,3.75rem)] leading-[1.05] tracking-[-0.03em]">Architecture</h1>
        <p className="mt-5 mb-14 max-w-[38rem] text-lg text-soft">Choose a part to see its job and what that choice costs. The full document follows.</p>
        <ArchitectureMap />
      </div>
      <div className="border-t border-line">
        <div className="wrap py-16">
          <article className="prose min-w-0" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </div>
    </>
  )
}

export const NotFound = () => (
  <div className="wrap py-32">
    <h1 className="text-4xl">There is no page at this address</h1>
    <p className="mt-4 text-soft">
      The link may be old. Start again from the <a className="text-link underline" href="./index.html">home page</a>.
    </p>
  </div>
)
