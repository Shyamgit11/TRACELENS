import { Menu, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { site } from '../lib/site'
import { GitHubMark, Mark } from './ui'

/** `up` leads from the current page to the site root, for example "../" inside /docs. */
export function Layout({ up, children }: { up: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const links = [
    ['Product', `${up}index.html#product`],
    ['Architecture', `${up}architecture.html`],
    ['Documentation', `${up}docs/quick-start.html`],
  ]
  return (
    <>
      <a href="#main" className="sr-only z-50 focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:rounded focus:bg-accent focus:px-4 focus:py-2 focus:text-page">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-line/70 bg-page/85 backdrop-blur-md">
        <div className="wrap flex h-16 items-center justify-between">
          <a href={`${up}index.html`} className="inline-flex items-center gap-2 font-display text-[17px] font-medium">
            <Mark />
            {site.name}
          </a>
          <nav aria-label="Main" className="hidden items-center gap-8 text-[15px] text-soft md:flex">
            {links.map(([name, href]) => (
              <a key={name} href={href} className="transition-colors hover:text-ink">
                {name}
              </a>
            ))}
            <a href={site.repo} className="inline-flex items-center gap-2 text-ink transition-colors hover:text-link">
              <GitHubMark />
              GitHub
            </a>
          </nav>
          <button type="button" className="-mr-2.5 grid size-11 place-items-center md:hidden" aria-expanded={open} aria-controls="menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
        {open && (
          <nav id="menu" aria-label="Main" className="wrap grid border-t border-line pt-2 pb-4 md:hidden">
            {[...links, ['GitHub', site.repo]].map(([name, href]) => (
              <a key={name} href={href} onClick={() => setOpen(false)} className="py-3 text-lg">
                {name}
              </a>
            ))}
          </nav>
        )}
      </header>
      <main id="main">{children}</main>
      <Footer up={up} />
    </>
  )
}

function Footer({ up }: { up: string }) {
  const columns: [string, [string, string][]][] = [
    [
      'Project',
      [
        ['Source code', site.repo],
        ['Releases', `${site.repo}/releases`],
        ['Roadmap', `${site.repo}#roadmap`],
      ],
    ],
    [
      'Learn',
      [
        ['Quick start', `${up}docs/quick-start.html`],
        ['AI pipeline', `${up}docs/ai-pipeline.html`],
        ['Detection method', `${up}docs/ml-methodology.html`],
        ['Security', `${up}docs/security.html`],
      ],
    ],
    [
      'Community',
      [
        ['Issues', `${site.repo}/issues`],
        ['Discussions', `${site.repo}/discussions`],
        ['Contributing', `${site.repo}/blob/main/CONTRIBUTING.md`],
      ],
    ],
  ]
  return (
    <footer className="border-t border-line">
      <div className="wrap grid gap-10 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <p className="inline-flex items-center gap-2 font-display text-lg font-medium">
            <Mark />
            {site.name}
          </p>
          <p className="mt-3 max-w-72 text-[15px] text-soft">Independently developed and released under the MIT licence.</p>
          <p className="mt-4 font-mono text-[13px] text-soft">Version {site.version}, early release</p>
        </div>
        {columns.map(([title, links]) => (
          <nav key={title} aria-label={title}>
            <p className="mb-3 text-[15px] font-medium">{title}</p>
            <ul className="space-y-1 text-[15px] text-soft">
              {links.map(([name, href]) => (
                <li key={name}>
                  <a href={href} className="inline-block py-1 transition-colors hover:text-ink">
                    {name}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  )
}
