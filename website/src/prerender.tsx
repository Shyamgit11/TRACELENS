import { renderToString } from 'react-dom/server'
import { Layout } from './components/Layout'
import { site } from './lib/site'
import { Home } from './pages/Home'
import { ArchitecturePage, type Doc, DocPage, NotFound } from './pages/Pages'

type Props = { html?: string; doc?: Doc; docs?: { slug: string; title: string }[] }

export function render(page: string, props: Props): string {
  return renderToString(
    <Layout up={page === 'doc' ? '../' : './'}>
      {page === 'home' && <Home />}
      {page === 'architecture' && <ArchitecturePage html={props.html ?? ''} />}
      {page === 'doc' && props.doc && <DocPage doc={props.doc} docs={props.docs ?? []} />}
      {page === 'missing' && <NotFound />}
    </Layout>,
  )
}
export { site }
