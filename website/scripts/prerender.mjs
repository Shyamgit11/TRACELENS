// Turns the built app into one static HTML file per page, with its text, title and description
// already inside, so search engines and link previews need no JavaScript.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { marked } from 'marked'
import { render, site } from '../dist-ssr/prerender.js'

const root = new URL('../', import.meta.url)
const repo = new URL('../../', import.meta.url)
const template = await readFile(new URL('dist/index.html', root), 'utf8')
const origin = process.env.SITE_URL?.replace(/\/$/, '')

const DOCS = [
  ['quick-start', 'Quick start', 'docs/development/quick-start.md'],
  ['sdk', 'Python SDK', 'sdk/python/README.md'],
  ['api', 'API', 'docs/api/README.md'],
  ['architecture-document', 'System architecture', 'docs/architecture/README.md'],
  ['database', 'Database', 'docs/architecture/database.md'],
  ['ai-pipeline', 'AI pipeline', 'docs/architecture/ai-pipeline.md'],
  ['ml-methodology', 'Detection method', 'docs/architecture/ml-methodology.md'],
  ['security', 'Security', 'docs/architecture/security.md'],
  ['deployment', 'Deployment', 'docs/development/deployment.md'],
]
const bySource = Object.fromEntries(DOCS.map(([slug, , file]) => [file, `${slug}.html`]))

async function markdown(file, prefix = '') {
  const text = await readFile(new URL(file, repo), 'utf8')
  const folder = file.slice(0, file.lastIndexOf('/') + 1)
  const html = await marked.parse(text, { gfm: true })
  return html
    .replaceAll('<table>', '<div class="table" tabindex="0"><table>')
    .replaceAll('</table>', '</table></div>')
    // Links between Markdown files become links between pages, or point at the repository.
    .replace(/(href|src)="(?!https?:|#|mailto:)([^"#]+)(#[^"]*)?"/g, (_, kind, target, hash = '') => {
      const path = new URL(target, `file:///${folder}`).pathname.slice(1)
      return bySource[path]
        ? `${kind}="${prefix}${bySource[path]}${hash}"`
        : `${kind}="${site.repo}/${kind === 'src' ? 'raw' : 'blob'}/main/${path}${hash}"`
    })
}

const escape = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

async function write(path, page, title, description, props = {}) {
  const url = origin && `${origin}/${path === 'index.html' ? '' : path}`
  const head = [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    '<meta property="og:type" content="website" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    page === 'missing' && '<meta name="robots" content="noindex" />',
    // Absolute addresses are needed here, so these appear only when SITE_URL is set.
    url && `<link rel="canonical" href="${url}" />`,
    url && `<meta property="og:url" content="${url}" />`,
    origin && `<meta property="og:image" content="${origin}/media/card.png" />`,
  ].filter(Boolean).join('\n    ')
  const data = JSON.stringify(props).replace(/</g, '\\u003c')
  let html = template
    .replace('<!--head-->', () => head)
    .replace('<div id="root"><!--app--></div>', () => `<div id="root" data-page="${page}">${render(page, props)}</div>
    <script type="application/json" id="page-data">${data}</script>`)
  if (path.includes('/')) html = html.replace(/(href|src)="\.\//g, (m, kind, i, all) => (all.slice(0, i).includes('<div id="root"') ? m : `${kind}="../`))
  await writeFile(new URL(`dist/${path}`, root), html)
}

await mkdir(new URL('dist/docs/', root), { recursive: true })
await write('index.html', 'home', `${site.name}: open-source observability that shows its evidence`, site.description)
await write('architecture.html', 'architecture', `Architecture | ${site.name}`, 'How TraceLens is built, and what each choice costs.', { html: await markdown('docs/architecture/README.md', 'docs/') })
await write('404.html', 'missing', `Page not found | ${site.name}`, 'There is no page at this address.')
const list = DOCS.map(([slug, title]) => ({ slug, title }))
for (const [slug, title, file] of DOCS) {
  await write(`docs/${slug}.html`, 'doc', `${title} | ${site.name}`, `${site.name} documentation: ${title}.`, {
    doc: { slug, title, html: await markdown(file) },
    docs: list,
  })
}
if (origin) {
  const urls = ['', 'architecture.html', ...DOCS.map(([s]) => `docs/${s}.html`)]
  await writeFile(new URL('dist/sitemap.xml', root), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${origin}/${u}</loc></url>`).join('\n')}\n</urlset>\n`)
}
await rm(new URL('dist-ssr/', root), { recursive: true })
console.log(`Wrote ${DOCS.length + 3} pages`)
