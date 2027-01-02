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
  ['reliability', 'Delivery and recovery', 'docs/architecture/reliability.md'],
  ['deployment', 'Deployment', 'docs/development/deployment.md'],
  ['production-readiness', 'Production readiness', 'docs/production-readiness.md'],
]
// Search titles and descriptions: what someone would look for, in words the page really covers.
const SEARCH = {
  'quick-start': ['Quick start: run it with Docker Compose', 'Run TraceLens on your own computer with Docker Compose, start the sample shop, inject a failure and watch the incident open.'],
  sdk: ['Python SDK for FastAPI logs and metrics', 'Send logs, metrics, heartbeats and deployments from a FastAPI service to TraceLens with the Python SDK.'],
  api: ['REST API reference', 'Reference for the TraceLens REST API: authentication, telemetry ingestion, log search, metrics, incidents and investigations.'],
  'architecture-document': ['System architecture', 'How TraceLens is built with FastAPI, PostgreSQL, Redis and Celery, and what each choice costs.'],
  database: ['PostgreSQL and pgvector database design', 'The TraceLens database design: daily partitions, latency histograms, indexes and incident memory with PostgreSQL and pgvector.'],
  'ai-pipeline': ['AI root cause analysis with checked citations', 'How TraceLens gathers evidence, asks an AI model for a probable cause, and rejects answers that cite evidence that does not exist.'],
  'ml-methodology': ['Anomaly detection with robust z-scores', 'How TraceLens detects anomalies in service metrics with median-based z-scores, moving averages and Isolation Forest, with evaluation results on synthetic data.'],
  security: ['Security design', 'How TraceLens protects accounts, API keys and telemetry, and removes secrets before anything is sent to an AI provider.'],
  reliability: ['Delivery guarantees and recovery', 'What TraceLens guarantees when Redis, a worker or the database fails, and how lost jobs come back.'],
  'production-readiness': ['Production readiness report', 'What has been tested in TraceLens, what has not, and the known security and operational risks.'],
  deployment: ['Self-hosting and deployment', 'How to host TraceLens yourself with Docker, including configuration, HTTPS with a reverse proxy, backup and restore.'],
}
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

const address = (path) => origin && `${origin}/${path === 'index.html' ? '' : path}`

/** Structured data. It states only what the page itself says. */
function schema(path, page, title, description) {
  if (!origin || page === 'missing') return null
  const home = { '@type': 'ListItem', position: 1, name: site.name, item: address('index.html') }
  const graph = page === 'home'
    ? [
        { '@type': 'WebSite', name: site.name, url: address('index.html'), description },
        {
          '@type': 'SoftwareApplication', name: site.name, url: address('index.html'), description,
          disambiguatingDescription: 'A self-hosted observability platform for web services. Not related to the AMD library of the same name.',
          applicationCategory: 'DeveloperApplication', operatingSystem: 'Linux, macOS, Windows (Docker)',
          softwareVersion: site.version, license: `${site.repo}/blob/main/LICENSE`, sameAs: [site.repo],
          image: `${origin}/media/card.png`, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          author: { '@type': 'Person', name: 'Shyam Awasthi', url: 'https://github.com/Shyamgit11' },
        },
        { '@type': 'SoftwareSourceCode', name: site.name, codeRepository: site.repo, programmingLanguage: ['Python', 'TypeScript'] },
      ]
    : [
        { '@type': 'TechArticle', headline: title.split(' | ')[0], description, url: address(path), isPartOf: { '@type': 'WebSite', name: site.name, url: address('index.html') } },
        { '@type': 'BreadcrumbList', itemListElement: [home, { '@type': 'ListItem', position: 2, name: title.split(' | ')[0], item: address(path) }] },
      ]
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`
}

async function write(path, page, title, description, props = {}, canonical = path) {
  const url = page === 'missing' ? null : address(canonical)
  const head = [
    `<title>${escape(title)}</title>`,
    `<meta name="description" content="${escape(description)}" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    '<meta property="og:type" content="website" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    // Proves to Google Search Console who owns the site. It is public by design.
    page === 'home' && '<meta name="google-site-verification" content="_ZMvCr_uh6fIdQBUBUBQGSF7I_pj5eVjhqp8Q_AGrK8" />',
    page === 'missing' && '<meta name="robots" content="noindex" />',
    // Absolute addresses are needed here, so these appear only when SITE_URL is set.
    url && `<link rel="canonical" href="${url}" />`,
    url && `<meta property="og:url" content="${url}" />`,
    origin && `<meta property="og:image" content="${origin}/media/card.png" />`,
    `<meta property="og:site_name" content="${site.name}" />`,
    schema(path, page, title, description),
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
await write('index.html', 'home', `${site.name}: open-source observability and root cause analysis`, 'Self-hosted, open-source observability for FastAPI and web services. Detects anomalies in logs and metrics, opens incidents and shows the evidence for the root cause.')
await write('architecture.html', 'architecture', `Observability platform architecture | ${site.name}`, SEARCH['architecture-document'][1], { html: (await markdown('docs/architecture/README.md', 'docs/')).replace(/<h1[^>]*>.*?<\/h1>/s, '') })
await write('404.html', 'missing', `Page not found | ${site.name}`, 'There is no page at this address.')
const list = DOCS.map(([slug, title]) => ({ slug, title }))
for (const [slug, title, file] of DOCS) {
  await write(`docs/${slug}.html`, 'doc', `${SEARCH[slug][0]} | ${site.name}`, SEARCH[slug][1], {
    doc: { slug, title, html: await markdown(file) },
    docs: list,
  }, slug === 'architecture-document' ? 'architecture.html' : `docs/${slug}.html`) // the same text is on the architecture page
}
if (origin) {
  const urls = ['', 'architecture.html', ...DOCS.filter(([s]) => s !== 'architecture-document').map(([s]) => `docs/${s}.html`)]
  const today = new Date().toISOString().slice(0, 10)
  await writeFile(new URL('dist/sitemap.xml', root), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${origin}/${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`)
}
await rm(new URL('dist-ssr/', root), { recursive: true })
console.log(`Wrote ${DOCS.length + 3} pages`)
