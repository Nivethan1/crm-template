// Post-build step for a PUBLIC DEMO only (npm run build:demo).
// A real instance holds private business data, so the default build tells search engines to stay away
// (index.html meta tag + X-Robots-Tag header). A demo build has no backend and only fictional data, so this
// removes those two lines from dist/ and refuses to run if a backend URL was baked into the bundle.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const dist = 'dist'
const assets = join(dist, 'assets')
for (const f of readdirSync(assets).filter((f) => f.endsWith('.js'))) {
  if (/https:\/\/[a-z0-9]{20}\.supabase\.co/.test(readFileSync(join(assets, f), 'utf8'))) {
    console.error(`STOP: ${f} contains a Supabase project URL. Build the demo with no VITE_SUPABASE_* variables.`)
    process.exit(1)
  }
}

const edit = (file, pattern) => {
  const path = join(dist, file)
  const before = readFileSync(path, 'utf8')
  const after = before.replace(pattern, '')
  if (after === before) { console.error(`STOP: expected robots line not found in ${file}`); process.exit(1) }
  writeFileSync(path, after)
}
edit('index.html', /[ \t]*<!--[^>]*search engines[^>]*-->\r?\n/)
edit('index.html', /[ \t]*<meta name="robots"[^>]*>\r?\n/)
edit('_headers', /[ \t]*X-Robots-Tag:[^\n]*\n?/)
console.log('Demo build ready: no backend URL found, search-engine indexing allowed.')
