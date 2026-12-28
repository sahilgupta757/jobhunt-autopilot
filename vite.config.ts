import { globSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { stripPrivate } from './src/data/private.ts'
import { parseMissingKeywords, type MissingKeyword } from './process/lib/rolesMarkdown.ts'

// Private pay is cut in Node, so the Private pay section never reaches the bundle.
const stripPrivatePay: Plugin = {
  name: 'strip-private-pay',
  enforce: 'pre',
  load(id) {
    const file = id.split('?')[0]
    // Outreach reads one number from inputs.toml, so no other value in that file reaches the bundle.
    if (/\/my-profile\/inputs\.toml$/u.test(file)) return `export default ${JSON.stringify(/^\s*invites_per_week\s*=\s*\d+/mu.exec(readFileSync(file, 'utf8'))?.[0] ?? '')}`
    return /\/my-profile\/(?:profile|work-portfolio|faq)\.md$/u.test(file) ? `export default ${JSON.stringify(stripPrivate(readFileSync(file, 'utf8')))}` : undefined
  },
}

// The board needs a few keywords from each role file and the paths of the resume PDFs. Importing those files one by one
// cost a request each, over 9,000 on every load, so Node reads them here and the page gets one small module.
// A role file or PDF saved on its own does not reload the page. The run writes prospects.csv or index.json after it, and that does.
const ROLE_FILES = 'virtual:role-files'
const ROLE_MD = /\/my-sessions\/ledger\/roles\/([^/]+)(?<!\.jd)\.md$/u
const roleFiles = (): Plugin => {
  const root = import.meta.dirname
  const parsed = new Map<string, MissingKeyword[]>() // by role id, kept between loads
  return {
    name: 'role-files',
    resolveId: (id) => (id === ROLE_FILES ? `\0${ROLE_FILES}` : undefined),
    load(id) {
      if (id !== `\0${ROLE_FILES}`) return undefined
      const missing: Record<string, MissingKeyword[]> = {}
      for (const f of globSync('my-sessions/ledger/roles/*.md', { cwd: root })) {
        const role = ROLE_MD.exec(`/${f}`)?.[1]
        if (!role) continue
        let k = parsed.get(role)
        if (!k) parsed.set(role, k = parseMissingKeywords(readFileSync(`${root}/${f}`, 'utf8')))
        if (k.length > 0) missing[role] = k
      }
      const pdfs = globSync(['my-applications/*/*.pdf', 'my-sessions/ledger/artifacts/*.pdf', 'my-profile/resume/**/*.pdf'], { cwd: root }).map((f) => `/${f}`)
      // The empty map stops Vite attaching a source map, which would be several times the size of the data.
      return { code: `export const missing = JSON.parse(${JSON.stringify(JSON.stringify(missing))})\nexport const pdfs = ${JSON.stringify(pdfs)}`, map: { mappings: '' } }
    },
    configureServer(server) {
      server.watcher.on('all', (_event, file) => {
        const role = ROLE_MD.exec(file)?.[1]
        if (!role && !file.endsWith('.pdf')) return
        if (role) parsed.delete(role)
        const mod = server.moduleGraph.getModuleById(`\0${ROLE_FILES}`)
        if (mod) server.moduleGraph.invalidateModule(mod)
      })
    },
  }
}

// The learn app brings its own global CSS (html, body, :root, *, bare class names). This PostCSS step runs on
// files under src/learn/ only and scopes every selector under .learn, so none of it can restyle the other tabs.
// The theme tokens still follow JobHunt's <html data-theme>, because the root selector moves in front of .learn.
const SCOPE = '.learn'
const ROOT_SCOPE = /^(?::root|html|body)$/u
function scopeSelector(sel: string): string {
  const s = sel.trim()
  if (s.startsWith(SCOPE)) return s
  if (ROOT_SCOPE.test(s)) return SCOPE
  if (s === '*' || s === '*, *::before, *::after') return `${SCOPE}, ${SCOPE} *`
  if (s === '*::before' || s === '*::after') return `${SCOPE} ${s}`
  const themed = /^((?::root|html)(?::not\([^)]*\)|\[[^\]]*\])+)\s*(.*)$/u.exec(s)
  if (themed) return themed[2] ? `${themed[1]} ${SCOPE} ${themed[2]}` : `${themed[1]} ${SCOPE}`
  const body = /^(?:html|body)\s+(.+)$/u.exec(s)
  return `${SCOPE} ${body ? body[1] : s}`
}
export const scopeLearnCss: NonNullable<NonNullable<import('vite').UserConfig['css']>['postcss']> = {
  plugins: [{
    postcssPlugin: 'scope-learn-css',
    Once(root: any) {
      const file: string = root.source?.input?.file ?? ''
      if (!file.includes('/src/learn/')) return
      root.walkRules((rule: any) => {
        let p = rule.parent
        while (p && p.type !== 'root') {
          if (p.type === 'atrule' && /keyframes|font-face/u.test(p.name)) return
          p = p.parent
        }
        rule.selectors = rule.selectors.map(scopeSelector)
      })
    },
  }],
}

export default defineConfig({
  plugins: [stripPrivatePay, roleFiles(), react()],
  css: { postcss: scopeLearnCss },
  // Scan only the app; .claude/worktrees holds a stale copy of the repo.
  optimizeDeps: { entries: ['index.html'] },
  // my-sessions/, my-applications/ and my-profile/ sit inside the project root, so Vite's fs.allow already covers them.
  // localhost only: with --host, every file under the repo root would be served to the network.
  // /api goes to the notebook server (server/index.ts). changeOrigin stays false, so the server sees Host localhost:7002.
  // my-notebook/ is ignored, so audio cache and bookmark writes never reload the page.
  server: {
    host: 'localhost',
    strictPort: true,
    port: Number(process.env.HUNT_DASH_PORT) || 7002, // env ports only for a second verification preview
    proxy: { '/api': { target: `http://127.0.0.1:${Number(process.env.HUNT_SERVER_PORT) || 7003}`, changeOrigin: false } },
    watch: { ignored: ['**/.claude/**', '**/.git/**', '**/my-notebook/**', '**/my-learn/**'] },
  },
})
