import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'

export function openSnapshot(root) {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0' }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key]

  function git(args, input) {
    try {
      return execFileSync('git', ['--no-pager', ...args], {
        cwd: root, input, env, maxBuffer: 16 * 1024 * 1024, timeout: 30000,
        stdio: ['pipe', 'pipe', 'pipe']
      })
    } catch {
      throw new Error('Git read failed. Check the repository, local objects and size limits.')
    }
  }

  const top = git(['rev-parse', '--show-toplevel']).toString().replace(/\r?\n$/, '')
  if (realpathSync(top) !== root) throw new Error('Select the repository root, not a subdirectory.')
  const commit = git(['rev-parse', '--verify', 'HEAD^{commit}']).toString().trim()
  const tree = new TextDecoder('utf-8', { fatal: true })
    .decode(git(['ls-tree', '-rlz', commit])).split('\0').filter(Boolean)
  const files = tree.map(entry => {
    const tab = entry.indexOf('\t')
    const [mode, , oid, size] = entry.slice(0, tab).split(/\s+/)
    return { path: entry.slice(tab + 1), mode, oid, bytes: Number(size) }
  })

  function history() {
    // Enumerate object IDs only, never commit messages or historical paths.
    const ids = git(['rev-list', '--objects', '--no-object-names', '--all', commit])
    const lines = git(['cat-file', '--batch-check'], ids).toString().trim().split('\n')
    const blobs = []
    for (const line of lines) {
      const [oid, type, size] = line.split(' ')
      if (type === 'missing') throw new Error('Incomplete history: missing local objects.')
      if (type === 'blob') blobs.push({ oid, bytes: Number(size) })
    }
    return blobs
  }

  let count = 0
  let total = 0
  function read({ oid, bytes }) {
    if (bytes > 512 * 1024) return { blocked: 'oversized' }
    total += bytes
    if (++count > 5000 || total > 64 * 1024 * 1024)
      throw new Error('Scan limit exceeded (5000 reads or 64 MiB). Narrow the selection.')
    const data = git(['cat-file', 'blob', oid])
    if (data.includes(0)) return { blocked: 'binary' }
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
      return { text }
    } catch {
      return { blocked: 'non-utf8' }
    }
  }
  return { commit, files, history, read }
}
