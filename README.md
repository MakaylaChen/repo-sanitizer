# repo-sanitizer

[中文说明](README.zh-CN.md) · [Static demo](docs/demo.png) · [Rules](src/rules.mjs)

I built this for the moment when I want to share **one useful folder**, not a whole repository. I can name the files I want, give the tool a private list of terms, and review a fresh copy without copying Git history.

![Demo: a name and an email are replaced, a credential file is skipped, and a math function is copied](docs/demo.gif)

## Try it in a temporary repository

Use Node.js 22.18+ and Git. No npm install, API key, or account needed.

```sh
git clone https://github.com/MakaylaChen/repo-sanitizer.git
cd repo-sanitizer
npm run demo
npm test
```

The demo creates a disposable Git repository with three fictional files, runs the CLI, prints the before and after text, and removes its own temporary files.

| Decision | What happens |
| --- | --- |
| COPY | A supported text file passes the rules and is copied unchanged. |
| MASK | Matched text is replaced. For example, `team@example.org` becomes `user@example.invalid`. |
| SKIP | No file is exported. Examples: a suspected credential, a symlink, or a name matching a private term in a path. |

## Review your own selection

Start with a trusted local repository. The commands below assume it is at `../sample` and contains a tracked `src` folder.

```sh
node bin/cli.mjs scan ../sample --include src
node bin/cli.mjs export ../sample --include src --out ../review
```

- I read the **committed HEAD** only. Staged, modified and untracked changes are not included. Scanning without `--include` checks the entire snapshot.
- Export requires at least one `--include`. Repeat it for more files or directories. Use exact repository-relative paths, no globs or trailing slash.
- Choose a **new directory** outside the source, in an existing private parent. Inspect `../review/preview/` file by file. Files are non-executable on Unix. No commit, push or history rewrite occurs.
- Keep `../review/report.json` and terminal logs private. The report stores decisions, counts, paths and Git IDs, not matched lines. Recognized identifying paths get a numbered placeholder. Unrecognized names may remain. A failed export can leave a private `.partial` directory; do not share it.

### Add names only you know

Create a UTF-8 file outside the source repository, e.g. `../names.private`:

```text
Lime Studio
Field Note
```

```sh
node bin/cli.mjs scan ../sample --include src --terms ../names.private --json
node bin/cli.mjs export ../sample --include src --terms ../names.private --out ../review-with-terms
```

One literal term per line, case-insensitive, up to 256 terms, 256 characters each and 32 KiB total. Include aliases separately. A term in file contents becomes `<name>`; a term in a path skips the file.

### Check older content

```sh
node bin/cli.mjs scan ../sample --history --check --json
```

`--history` checks reachable local blob contents across **all local refs**, including HEAD, regardless of `--include`. It reports flagged object IDs and rule names, not previous paths, commit messages or authors. It cannot see missing history in a shallow clone. It never cleans the original history.

Exit status: **0** completed, **1** error, **2** only with `--check` for any mask, skip, flagged or unreadable history blob. With `export --check`, the review folder is still written on status 2.

## How it works

```mermaid
flowchart LR
  H[Committed HEAD] --> S[Selected paths]
  S --> R[Path and text rules]
  R -->|Copy or mask| P[Local preview]
  R -->|All decisions| J[Private report]
  B[Optional history scan] --> J
```

The [rules](src/rules.mjs) recognize common credential assignments, key headers, some database URLs and token formats. They mask common URLs, email addresses, selected domain suffixes, local home paths, IPv4-like strings and some Chinese mobile numbers. Only allowlisted source and text extensions are eligible. Hidden paths, binaries, invalid UTF-8 and files over 512 KiB are skipped.

Designed for small snapshots: 5,000 blob reads or 64 MiB combined, including repeated reads for history. Each Git call has a 16 MiB output limit and a 30-second timeout.

**A preview is not clearance to publish.** Patterns can miss sensitive information or break code. I still check permissions, licenses, business logic, every filename and every line, and run tests before sharing. Use a dedicated secret scanner as a separate check.
