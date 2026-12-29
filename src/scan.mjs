import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { openSnapshot } from './git.mjs'
import { pathRisk, rulesFor } from './rules.mjs'

export function scan(root, { include = [], terms = [], history = false }) {
  const source = openSnapshot(root)
  const inspect = rulesFor(terms)
  const report = { commit: source.commit, files: [], history: null }
  const preview = new Map()

  const matches = (file, part) => file.path === part || file.path.startsWith(part + '/')
  for (const part of include) {
    if (!part || !source.files.some(file => matches(file, part)))
      throw new Error('Selection did not match a tracked file or directory in HEAD.')
  }

  function inspectBlob(file) {
    const data = source.read(file)
    return data.blocked ? data : inspect(data.text)
  }

  for (const [index, file] of source.files.entries()) {
    if (include.length && !include.some(part => matches(file, part))) continue
    const name = inspect(file.path)
    const masked = name.blocked || name.text !== file.path || /\p{C}/u.test(file.path)
    const path = masked ? '[hidden path #' + (index + 1) + ']' : file.path
    const risk = masked ? 'identifying-path' :
      !['100644', '100755'].includes(file.mode) ? 'not-regular' : pathRisk(path)
    const result = risk ? { blocked: risk } : inspectBlob(file)
    if (result.blocked) {
      report.files.push({ path, action: 'skip', reason: result.blocked })
      continue
    }
    const action = Object.keys(result.edits).length ? 'mask' : 'copy'
    report.files.push({ path, action, edits: result.edits })
    preview.set(file.path, result.text)
  }

  if (history) {
    const summary = { scanned: 0, flagged: [], unreadable: 0 }
    for (const blob of source.history()) {
      const result = inspectBlob(blob)
      if (['oversized', 'binary', 'non-utf8'].includes(result.blocked)) {
        summary.unreadable++
        continue
      }
      summary.scanned++
      const rules = result.blocked ? [result.blocked] : Object.keys(result.edits)
      if (rules.length) summary.flagged.push({ oid: blob.oid, rules })
    }
    report.history = summary
  }
  return { report, preview }
}

export function writeReview(root, destination, { preview, report }) {
  const target = resolve(destination)
  const parent = realpathSync(dirname(target))
  const rel = relative(root, parent)
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
    throw new Error('Output must be outside the source repository.')
  const output = join(parent, basename(target))
  // Reserve a fresh directory; never merge with a previous export.
  mkdirSync(output, { mode: 0o700 })
  const staging = join(output, '.partial')
  mkdirSync(staging, { mode: 0o700 })
  for (const [path, text] of preview) {
    const file = join(staging, path)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
  }
  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 })
  renameSync(staging, join(output, 'preview'))
}
