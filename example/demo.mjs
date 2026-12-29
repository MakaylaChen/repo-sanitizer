import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = mkdtempSync(join(tmpdir(), 'sanitizer-demo-'))
const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url))
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
for (const key of Object.keys(env)) {
  if (key.startsWith('GIT_') && !['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'].includes(key))
    delete env[key]
}
const run = (program, ...args) => execFileSync(program, args, { cwd: base, env, encoding: 'utf8' })
try {
  run('git', 'init', '-q', 'sample')
  mkdirSync(join(base, 'sample/src'))
  writeFileSync(join(base, 'names.private'), 'Lime Studio\n')
  writeFileSync(join(base, 'sample/src/about.md'), 'Lime Studio | team@example.org\n')
  writeFileSync(join(base, 'sample/src/math.ts'), 'export const square = (n: number) => n * n\n')
  writeFileSync(join(base, 'sample/src/access.ts'), 'const password = "fictional-demo-only"\n')
  run('git', '-C', 'sample', 'add', 'src')
  run('git', '-C', 'sample', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.org',
    'commit', '-qm', 'Example only')
  console.log(run(process.execPath, cli, 'export', 'sample', '--include', 'src',
    '--out', 'review', '--terms', 'names.private', '--history').trim())
  console.log('Before: ' + readFileSync(join(base, 'sample/src/about.md'), 'utf8').trim())
  console.log('After:  ' + readFileSync(join(base, 'review/preview/src/about.md'), 'utf8').trim())
} finally {
  rmSync(base, { recursive: true, force: true })
}
