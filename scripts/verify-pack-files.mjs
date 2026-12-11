// Release gate: `npm pack --dry-run` must contain only the compiled package, the vendored ops
// assets, and the metadata npm always includes. Every export target must be inside that tarball.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const out = execFileSync('npm', ['pack', '--dry-run', '--json'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
})
const packed = JSON.parse(out)[0]
const files = new Set(packed.files.map((file) => file.path))
const allowedExact = new Set(['LICENSE', 'NOTICE', 'README.md', 'package.json'])
const unwanted = [...files].filter((path) => !allowedExact.has(path) && !path.startsWith('dist/') && !path.startsWith('ops/'))

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const missingExports = []
for (const [subpath, entry] of Object.entries(pkg.exports ?? {})) {
  for (const [condition, target] of Object.entries(entry)) {
    if (!files.has(target.replace(/^\.\//, ''))) missingExports.push(`${subpath}.${condition} -> ${target}`)
  }
}

if (unwanted.length > 0 || missingExports.length > 0) {
  if (unwanted.length > 0) console.error(`npm pack would ship unexpected files:\n- ${unwanted.join('\n- ')}`)
  if (missingExports.length > 0) console.error(`npm pack misses export targets:\n- ${missingExports.join('\n- ')}`)
  process.exit(1)
}

console.log(`npm pack file list ok (${packed.files.length} files)`)
