import { extname } from 'node:path/posix'

const allowed = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rs', '.go', '.java',
  '.c', '.h', '.cpp', '.css', '.scss', '.html', '.vue', '.md', '.txt'
])
const blockedDir = /^(?:node_modules|dist|vendor|build|coverage|backups?|secrets?|credentials?|exports?|fixtures?|logs?)$/i
const sensitive = [
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i],
  ['connection-string', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\//i],
  ['credential', /(?:password|passwd|secret|token|api[-_]?key|authorization)["']?\s*[:=]\s*\S/i],
  ['token', /\b(?:gh[pousr]_[\w-]{20,}|github_pat_[\w-]{20,}|AKIA[A-Z0-9]{16}|sk-[\w-]{20,}|Bearer\s+\S+)/i],
  ['url-credentials', /\b[a-z][\w+.-]*:\/\/[^\s/]*@/i],
  ['large-inline-data', /[a-z0-9+/=_-]{160}/i]
]

export function pathRisk(path) {
  const parts = path.split('/')
  if (parts.some(p => !p || p.startsWith('.') || /[. ]$/.test(p) ||
      /[\\:*?"<>|\p{C}]/u.test(p) || /^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(p)))
    return 'unsafe-path'
  if (parts.some(p => blockedDir.test(p))) return 'excluded-folder'
  if (/(?:^|[\/_.-])(?:secrets?|private|credentials?|passwords?|tokens?|config|id_rsa|id_ed25519)(?:[\/_.-]|$)/i.test(path))
    return 'sensitive-name'
  if (!allowed.has(extname(path).toLowerCase()) || /\.min\./i.test(path)) return 'unsupported-file'
  return null
}

export function rulesFor(terms = []) {
  const replacements = [
    ['url', /\b(?:https?|ftp):\/\/[^\s"'<>，。；）)\]}]+/gi, 'https://example.invalid'],
    ['email', /[\w.+%-]{1,128}@[\w.-]{1,253}\.[a-z]{2,}/gi, 'user@example.invalid'],
    ['local-path', /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\s"'<>]+/gi, '<local-path>'],
    ['ipv4', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '192.0.2.1'],
    ['phone', /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, '<phone>'],
    ['domain', /\b(?:[a-z0-9-]{1,63}\.){1,10}(?:com|org|net|io|cn|co|dev|internal|local|edu|app|cloud)\b/gi, 'example.invalid']
  ]
  const escaped = [...new Set(terms)].sort((a,b) => b.length - a.length)
    .map(t => t.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
  if (escaped.length) replacements.push(['custom', new RegExp(escaped.join('|'), 'giu'), '<name>'])

  return function inspect(text) {
    for (const [reason, pattern] of sensitive) {
      if (pattern.test(text)) return { blocked: reason }
    }
    const edits = {}
    for (const [kind, pattern, mask] of replacements) {
      text = text.replace(pattern, () => {
        edits[kind] = (edits[kind] ?? 0) + 1
        return mask
      })
    }
    return { text, edits }
  }
}
