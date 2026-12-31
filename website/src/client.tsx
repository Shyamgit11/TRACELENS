import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/inter/wght.css'
import '@fontsource/jetbrains-mono/400.css'
import './index.css'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { Layout } from './components/Layout'
import { Home } from './pages/Home'
import { ArchitecturePage, type Doc, DocPage, NotFound } from './pages/Pages'

// The build writes the page name and its content into the HTML, so nothing is fetched twice.
const root = document.getElementById('root') as HTMLElement
const page = root.dataset.page ?? 'home'
const data = JSON.parse(document.getElementById('page-data')?.textContent ?? '{}')

const content = {
  home: () => <Home />,
  architecture: () => <ArchitecturePage html={data.html} />,
  doc: () => <DocPage doc={data.doc as Doc} docs={data.docs} />,
  missing: () => <NotFound />,
}[page]
const app = <Layout up={page === 'doc' ? '../' : './'}>{content?.()}</Layout>

if (root.dataset.page) hydrateRoot(root, app)
else createRoot(root).render(app)
