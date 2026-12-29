import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rulesFor, pathRisk } from '../src/rules.mjs'
import { writeReview } from '../src/scan.mjs'

const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url))

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'repo-check-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  env.GIT_CONFIG_GLOBAL = '/dev/null'
  env.GIT_CONFIG_NOSYSTEM = '1'
  const path = p => join(cwd, p)
  const write = (p, data) => writeFileSync(path(p), data)
  const read = p => readFileSync(path(p), 'utf8')
  const git = (...args) => execFileSync('git', ['-C', 'input', ...args], { cwd, env, encoding: 'utf8' })
  const commit = () => {
    git('add', '--all', '--force')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'snapshot')
  }
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' })
  mkdirSync(path('input/src'), { recursive: true })
  git('init', '-q')
  write('input/src/ok.ts', 'export const n = 1\n')
  commit()
  return { path, read, write, git, commit, run }
}

test('scan reads HEAD, never staged, changed or untracked content', t => {
  const { write, git, run, path } = fixture(t)
  write('input/src/ok.ts', 'password = "not committed"')
  git('add', 'src')
  write('input/src/temp.ts', 'accessToken = "example"')
  const result = run('scan', 'input', '--check', '--json')
  assert.equal(result.status, 0)
  assert.deepEqual(JSON.parse(result.stdout).files, [{ path: 'src/ok.ts', action: 'copy', edits: {} }])
  assert.deepEqual(readdirSync(path('')), ['input'])
})

test('export limits scope, masks literal terms and avoids leaking raw matches into the report', t => {
  const { path, write, read, commit, run } = fixture(t)
  write('words.private', 'A+B\n蓝桥\n')
  write('input/src/notes.md', '蓝桥 A+b alice@example.org https://demo.example.org/docs')
  write('input/src/蓝桥.md', 'skip this file')
  write('input/other.md', 'not selected')
  commit()
  const result = run('export', 'input', '--include', 'src', '--terms', 'words.private', '--out', 'review')
  assert.equal(result.status, 0)
  assert.deepEqual(readdirSync(path('review/preview')), ['src'])
  assert.deepEqual(readdirSync(path('review/preview/src')).sort(), ['notes.md', 'ok.ts'])
  assert.equal(read('review/preview/src/notes.md'), '<name> <name> user@example.invalid https://example.invalid')
  assert.equal(read('review/preview/src/ok.ts'), read('input/src/ok.ts'))
  assert.match(read('input/src/notes.md'), /蓝桥/)
  assert.doesNotMatch(result.stdout + read('review/report.json'), /alice|蓝桥|a\+b|demo\.example/i)
})

test('block credential files, hidden paths, binary, invalid UTF-8 and oversized blobs', t => {
  const { write, commit, run, path } = fixture(t)
  write('input/src/access.ts', 'const apiKey = "fictional-only"')
  write('input/src/.env', 'EXAMPLE=hidden')
  write('input/src/a.txt', Buffer.from([0, 1]))
  write('input/src/b.txt', Buffer.from([255]))
  write('input/src/c.txt', ' '.repeat(512 * 1024 + 1))
  commit()
  const result = run('export', 'input', '--include', 'src', '--out', 'out', '--check')
  assert.equal(result.status, 2)
  assert.deepEqual(readdirSync(path('out/preview/src')), ['ok.ts'])
  for (const code of ['credential', 'unsafe-path', 'binary', 'non-utf8', 'oversized'])
    assert.ok(result.stdout.includes(code))
  assert.doesNotMatch(result.stdout, /fictional-only/)
})

test('reject overwrites, missing selection and paths nested inside source', t => {
  const { run, path, write } = fixture(t)
  write('existing', 'keep me')
  const args = ['export', 'input', '--include', 'src', '--out']
  for (const bad of ['existing', 'input/output', 'input/src/generated']) {
    assert.equal(run(...args, bad).status, 1)
  }
  assert.equal(run('export', 'input', '--out', 'out').status, 1)
  assert.equal(run('export', 'input', '--include', 'sr', '--out', 'out').status, 1)
  assert.equal(run('scan', 'input/src').status, 1)
  assert.equal(run('scan', 'input', '--terms', 'input/src/ok.ts').status, 1)
  assert.equal(existsSync(path('input/output')), false)
  assert.equal(existsSync(path('out')), false)
  assert.equal(readFileSync(path('existing'), 'utf8'), 'keep me')
})

test('a failed write never exposes an incomplete preview', t => {
  const { path } = fixture(t)
  const preview = new Map([['one.ts', 'ok'], ['one.ts/two.ts', 'conflict']])
  assert.throws(() => writeReview(path('input'), path('out'), { preview, report: {} }))
  assert.equal(existsSync(path('out/preview')), false)
  assert.equal(existsSync(path('out/report.json')), false)
})

test('skip symlinks and refuse output through an alias back to the repo', t => {
  const { run, path, commit, write } = fixture(t)
  write('outside.txt', 'private text')
  symlinkSync(path('outside.txt'), path('input/src/alias.txt'))
  symlinkSync(path('input'), path('alias'))
  commit()
  const args = ['export', 'input', '--include', 'src', '--out']
  assert.equal(run(...args, 'alias/out').status, 1)
  assert.equal(run(...args, 'review').status, 0)
  assert.deepEqual(readdirSync(path('review/preview/src')), ['ok.ts'])
})

test('history reports a removed credential by object ID, not by value', t => {
  const { run, path, git, commit, write } = fixture(t)
  write('input/old.txt', 'const token = "fictional-test-only"')
  commit()
  const oid = git('rev-parse', 'HEAD:old.txt').trim()
  rmSync(path('input/old.txt'))
  commit()
  assert.equal(run('scan', 'input', '--check').status, 0)
  const result = run('scan', 'input', '--json', '--history', '--check')
  assert.equal(result.status, 2)
  assert.deepEqual(JSON.parse(result.stdout).history.flagged, [{ oid, rules: ['credential'] }])
  assert.doesNotMatch(result.stdout, /fictional-test-only|old\.txt/)
})

test('hard exclusions win over rewriting and unsafe paths are rejected', () => {
  const inspect = rulesFor(['Special'])
  for (const value of ['postgresql://example.invalid', '-----BEGIN PRIVATE KEY-----',
    'https://user:pass@example.invalid', 'authorization: test-only']) assert.ok(inspect(value).blocked)
  for (const file of ['../ok.ts', 'src/CON.txt', 'dist/a.ts', 'src/a.json', '.git/file.ts', 'a\\b.ts'])
    assert.ok(pathRisk(file))
  assert.equal(inspect('Special 192.0.2.20 /home/sample/file docs.example.com').text,
    '<name> 192.0.2.1 <local-path> example.invalid')
})
