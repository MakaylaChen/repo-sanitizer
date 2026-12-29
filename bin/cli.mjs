#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { scan, writeReview } from '../src/scan.mjs'

const help = [
  'repo-sanitizer <scan|export> <repo> [options]',
  '  --include PATH   Tracked file or directory, repeatable. Required for export.',
  '  --terms FILE     Private UTF-8 list of literal names, outside the repository.',
  '  --history        Inspect reachable local blobs across all refs (not just the selection).',
  '  --out DIR        New directory outside the repository. Required for export.',
  '  --json           Print the local report as JSON.',
  '  --check          Exit 2 for masks, exclusions, or history findings/gaps.',
  'Reads committed HEAD, not the working tree. Review every file before sharing.'
].join('\n')

function readTerms(file, root) {
  if (!file) return []
  const path = realpathSync(file)
  const rel = relative(root, path)
  if (rel !== '..' && !rel.startsWith('..' + sep))
    throw new Error('Place your private word list outside the repository.')
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > 32768) throw new Error('Invalid word list (maximum 32 KiB).')
  const words = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  if (!words.length || words.length > 256 || words.some(w => w.length > 256))
    throw new Error('Provide 1-256 nonempty terms of at most 256 characters each.')
  return words
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      include: { type: 'string', multiple: true },
      terms: { type: 'string' }, out: { type: 'string' },
      history: { type: 'boolean' }, json: { type: 'boolean' }, check: { type: 'boolean' }
    }
  })
  if (values.help) return console.log(help)
  const [cmd, directory] = positionals
  const exporting = cmd === 'export'
  if (positionals.length !== 2 || (!exporting && cmd !== 'scan') ||
      (exporting ? !values.out || !values.include?.length : values.out !== undefined) ||
      values.terms === '') throw new Error(help)

  const root = realpathSync(directory)
  const result = scan(root, {
    include: values.include, terms: readTerms(values.terms, root), history: values.history
  })
  if (exporting) writeReview(root, values.out, result)
  const { files, history } = result.report
  if (values.json) {
    console.log(JSON.stringify(result.report, null, 2))
  } else {
    console.log('HEAD snapshot | ' + files.length + ' selected')
    for (const { path, action, edits, reason } of files) {
      const detail = reason ?? Object.keys(edits).join(', ')
      console.log(action.toUpperCase().padEnd(6) + path + (detail ? '  [' + detail + ']' : ''))
    }
    if (history) console.log('History: %d scanned, %d flagged, %d unreadable',
      history.scanned, history.flagged.length, history.unreadable)
    if (exporting) console.log('Wrote preview/ and report.json. Review before sharing.')
    else console.log('Dry run. No files written.')
  }
  if (values.check && (files.some(f => f.action !== 'copy') || history?.flagged.length ||
    history?.unreadable)) process.exitCode = 2
}

try {
  main()
} catch (error) {
  // System errors can contain raw paths or argument values.
  const message = error.code || error.constructor !== Error
    ? 'Check paths, permissions, encoding and options. Output must not exist. See --help.'
    : error.message
  console.error('repo-sanitizer: ' + message)
  process.exitCode = 1
}
