import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

const toolRoot = resolve(import.meta.dirname, '../..')
const require = createRequire(join(toolRoot, 'package.json'))
const hash = (text) => createHash('sha256').update(text).digest('hex')
const git = (cwd, args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const isSource = (file) =>
  /\.tsx?$/.test(file) && !/\.(test|spec|fixture)\.[cm]?[jt]sx?$/.test(file)

export function compiler() {
  const direct = require('typescript')
  if (direct.createSourceFile) {
    return direct
  }
  // TypeScript 7's native CLI has no JS AST API; reuse an installed JS compiler, never install one.
  const store = join(toolRoot, 'node_modules/.pnpm')
  for (const name of readdirSync(store)
    .filter((n) => n.startsWith('typescript@'))
    .sort()
    .toReversed()) {
    const entry = join(store, name, 'node_modules/typescript/lib/typescript.js')
    if (existsSync(entry)) {
      return require(entry)
    }
  }
  throw new Error(
    'No installed TypeScript JavaScript compiler API; provide that prerequisite before auditing.'
  )
}

function gitTree(cwd, ref) {
  return Object.fromEntries(
    git(cwd, ['ls-tree', '-r', '-z', ref])
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const separator = line.indexOf('\t')
        return [line.slice(separator + 1), line.slice(0, separator)]
      })
  )
}

export function compareTrees(base, studio, upstream) {
  return [...new Set([...Object.keys(base), ...Object.keys(studio), ...Object.keys(upstream)])]
    .sort()
    .flatMap((path) => {
      const [b, l, u] = [base[path] ?? null, studio[path] ?? null, upstream[path] ?? null]
      if (b === l && b === u) {
        return []
      }
      const classification =
        l === u ? 'converged' : b === l ? 'upstream_only' : b === u ? 'studio_only' : 'both_changed'
      return [{ path, classification, base: b, studio: l, upstream: u }]
    })
}

function filesUnder(path) {
  if (!existsSync(path)) {
    return []
  }
  return readdirSync(path).flatMap((name) => {
    const child = join(path, name)
    return statSync(child).isDirectory() ? filesUnder(child) : [child]
  })
}

export function extractFile(ts, filename, text) {
  const sf = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true)
  const output = {
    rpc: [],
    cli: [],
    unions: {},
    arrays: {},
    unresolved: sf.parseDiagnostics.map((d) => ({
      kind: 'parse_error',
      file: filename,
      code: d.code
    }))
  }
  const literal = (node) =>
    node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : null
  function visit(node) {
    if (ts.isTypeAliasDeclaration(node)) {
      const values = []
      function collect(n) {
        if (ts.isLiteralTypeNode(n) && ts.isStringLiteral(n.literal)) {
          values.push(n.literal.text)
        }
        ts.forEachChild(n, collect)
      }
      collect(node.type)
      output.unions[node.name.text] = values
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      let value = node.initializer
      while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) {
        value = value.expression
      }
      if (ts.isArrayLiteralExpression(value)) {
        output.arrays[node.name.getText(sf)] = value.elements.map(literal).filter((v) => v !== null)
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      const props = Object.fromEntries(
        node.properties
          .filter(ts.isPropertyAssignment)
          .map((p) => [p.name.getText(sf).replaceAll(/["']/g, ''), p.initializer])
      )
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
      if (filename.includes('/rpc/methods/') && props.name && props.handler) {
        const id = literal(props.name)
        if (id) {
          output.rpc.push({
            id,
            file: filename,
            line,
            paramsExpression: props.params?.getText(sf) ?? null,
            definitionSha256: hash(node.getText(sf))
          })
        } else {
          output.unresolved.push({
            kind: 'rpc',
            file: filename,
            line,
            expression: props.name.getText(sf)
          })
        }
      }
      if (
        filename.includes('/cli/specs/') &&
        props.path &&
        ts.isArrayLiteralExpression(props.path)
      ) {
        const parts = props.path.elements.map(literal)
        if (parts.every((v) => v !== null)) {
          output.cli.push({
            id: parts.join(' '),
            file: filename,
            line,
            summary: literal(props.summary),
            definitionSha256: hash(node.getText(sf))
          })
        } else {
          output.unresolved.push({
            kind: 'cli',
            file: filename,
            line,
            expression: props.path.getText(sf)
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return output
}

function scan(cwd, tree, ts) {
  const rpc = [],
    cli = [],
    unresolved = []
  for (const folder of ['src/main/runtime/rpc/methods', 'src/cli/specs']) {
    for (const path of filesUnder(join(cwd, folder)).filter(isSource)) {
      const result = extractFile(
        ts,
        relative(cwd, path).replaceAll('\\', '/'),
        readFileSync(path, 'utf8')
      )
      rpc.push(...result.rpc)
      cli.push(...result.cli)
      unresolved.push(...result.unresolved)
    }
  }
  function typeValues(paths, alias, array) {
    return [
      ...new Set(
        paths
          .filter((path) => existsSync(join(cwd, path)))
          .flatMap((path) => {
            const result = extractFile(ts, path, readFileSync(join(cwd, path), 'utf8'))
            unresolved.push(...result.unresolved)
            return [...(result.unions[alias] ?? []), ...(result.arrays[array] ?? [])]
          })
      )
    ]
  }
  const paths = Object.keys(tree)
  return {
    rpc: rpc.sort((a, b) => a.id.localeCompare(b.id)),
    cli: cli.sort((a, b) => a.id.localeCompare(b.id)),
    settings: typeValues(
      ['src/renderer/src/lib/settings-navigation-types.ts'],
      'SettingsNavTarget',
      'SETTINGS_NAV_TARGETS'
    ),
    views: typeValues(['src/shared/types.ts', 'src/shared/ui-chrome-types.ts'], 'TopLevelView'),
    agents: typeValues(['src/shared/types.ts', 'src/shared/tui-agent.ts'], 'TuiAgent'),
    readme: readFileSync(join(cwd, 'README.md'), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('### '))
      .map((line) => line.slice(4)),
    main: [
      ...new Set(
        paths
          .filter((p) => p.startsWith('src/main/') && p.split('/').length > 3)
          .map((p) => p.split('/')[2])
      )
    ].sort(),
    skills: paths.filter((p) => /^skills\/[^/]+\/SKILL\.md$/.test(p)).map((p) => p.split('/')[1]),
    unresolved
  }
}

export function classify(policy, kind, value) {
  const key =
    kind === 'rpc' ? value.id.split('.')[0] : kind === 'cli' ? value.id.split(' ')[0] : value
  if (kind === 'agents') {
    return policy.recognizedAgentTypes.includes(key) ? ['agents'] : []
  }
  if (policy.namedSurfaces?.[kind]?.[key]) {
    return [policy.namedSurfaces[kind][key]]
  }
  const matches = policy.domains.filter((domain) =>
    kind === 'docs'
      ? (domain.docs ?? []).some((pattern) => new RegExp(pattern).test(value))
      : (domain[kind] ?? []).includes(key)
  )
  return matches.map((domain) => domain.id)
}

export function surfaceDelta(previous, next) {
  const key = (value) => (typeof value === 'string' ? value : value.id)
  const a = new Set(previous.map(key)),
    b = new Set(next.map(key))
  const definitions = (rows, id) =>
    rows
      .filter((row) => key(row) === id && row.definitionSha256)
      .map((row) => row.definitionSha256)
      .sort()
  const modified = [...b]
    .filter(
      (id) =>
        a.has(id) &&
        JSON.stringify(definitions(previous, id)) !== JSON.stringify(definitions(next, id))
    )
    .sort()
  return {
    added: [...b].filter((k) => !a.has(k)).sort(),
    removed: [...a].filter((k) => !b.has(k)).sort(),
    modified
  }
}

function option(args, name, fallback) {
  const index = args.indexOf(name)
  if (index === -1) {
    return fallback
  }
  if (!args[index + 1] || args[index + 1].startsWith('--')) {
    throw new Error(`Missing value for ${name}`)
  }
  return args[index + 1]
}

function main(args) {
  const local = resolve(option(args, '--local', toolRoot))
  const upstream = resolve(option(args, '--upstream', ''))
  const base = option(args, '--base')
  const output = option(args, '--output')
  if (!base || !output || !args.includes('--upstream')) {
    throw new Error(
      'Required: --upstream CHECKOUT --base COMMIT --output NEW_DIRECTORY; optional --docs-index JSON --previous JSON'
    )
  }
  if (existsSync(output)) {
    throw new Error('Output directory already exists; use a new checkpoint directory.')
  }
  for (const cwd of [local, upstream]) {
    if (
      git(cwd, ['status', '--porcelain', '--untracked-files=all', '--', 'src', 'README.md']).trim()
    ) {
      throw new Error(`Source changes in ${cwd}; freeze a commit before inventory.`)
    }
  }
  const policy = JSON.parse(
    readFileSync(join(toolRoot, 'docs/reference/orca-native-capability-policy.json'), 'utf8')
  )
  const ts = compiler()
  const trees = {
    base: gitTree(local, base),
    studio: gitTree(local, 'HEAD'),
    upstream: gitTree(upstream, 'HEAD')
  }
  const changed = compareTrees(trees.base, trees.studio, trees.upstream)
  const surfaces = {
    studio: scan(local, trees.studio, ts),
    upstream: scan(upstream, trees.upstream, ts)
  }
  const coverage = [],
    issues = []
  for (const [snapshot, source] of Object.entries(surfaces)) {
    for (const kind of ['rpc', 'cli', 'settings', 'views', 'agents', 'readme', 'main', 'skills']) {
      for (const item of source[kind]) {
        const domains = classify(policy, kind, item)
        const row = { snapshot, kind, id: typeof item === 'string' ? item : item.id, domains }
        coverage.push(row)
        if (domains.length !== 1) {
          issues.push({ ...row, reason: domains.length ? 'ambiguous_domain' : 'unmapped_domain' })
        }
      }
    }
    issues.push(
      ...source.unresolved.map((item) => ({
        snapshot,
        ...item,
        reason: 'dynamic_surface_requires_review'
      }))
    )
    // A moved declaration must fail closed instead of looking like zero capabilities.
    for (const kind of ['rpc', 'cli', 'settings', 'views', 'agents']) {
      if (!source[kind].length) {
        issues.push({ snapshot, kind, reason: 'empty_required_surface' })
      }
    }
  }
  const docsPath = option(args, '--docs-index')
  const docs = docsPath ? JSON.parse(readFileSync(docsPath, 'utf8')) : null
  if (docs) {
    for (const page of docs.pages) {
      const path = new URL(page.url).pathname.replace(/^\/docs/, '')
      const domains = classify(policy, 'docs', path)
      coverage.push({ snapshot: 'official_docs', kind: 'docs', id: page.url, domains })
      if (page.status !== 'retrieved' || domains.length !== 1) {
        issues.push({
          id: page.url,
          kind: 'docs',
          reason: 'unretrieved_or_unmapped_document',
          domains
        })
      }
    }
  }
  const delta = Object.fromEntries(
    ['rpc', 'cli', 'settings', 'views', 'agents', 'readme', 'main', 'skills'].map((kind) => [
      kind,
      surfaceDelta(surfaces.studio[kind], surfaces.upstream[kind])
    ])
  )
  const previousPath = option(args, '--previous')
  const previous = previousPath ? JSON.parse(readFileSync(previousPath, 'utf8')) : null
  const docsDelta =
    previous?.docs && docs
      ? surfaceDelta(
          previous.docs.pages.map((page) => ({ id: page.url, definitionSha256: page.sha256 })),
          docs.pages.map((page) => ({ id: page.url, definitionSha256: page.sha256 }))
        )
      : null
  const updateDelta = previous
    ? Object.fromEntries(
        Object.keys(delta).map((kind) => [
          kind,
          surfaceDelta(previous.surfaces.upstream[kind], surfaces.upstream[kind])
        ])
      )
    : null
  const previousTree = previous ? gitTree(upstream, previous.refs.upstream) : null
  const upstreamIncrementalChangedPaths = previousTree
    ? compareTrees(previousTree, previousTree, trees.upstream).map((row) => row.path)
    : null
  // Unchanged names do not prove unchanged contracts; every changed upstream path remains reviewable.
  const reviewRequired = Boolean(
    upstreamIncrementalChangedPaths?.length ||
    (docsDelta &&
      (docsDelta.added.length || docsDelta.removed.length || docsDelta.modified.length)) ||
    (updateDelta &&
      Object.values(updateDelta).some(
        (d) => d.added.length || d.removed.length || d.modified.length
      ))
  )
  const facts = {
    schema: 'orca-native-upstream-audit.v1',
    observedAt: new Date().toISOString(),
    compilerVersion: ts.version,
    scannerSha256: hash(readFileSync(import.meta.filename)),
    refs: {
      base: git(local, ['rev-parse', base]).trim(),
      studio: git(local, ['rev-parse', 'HEAD']).trim(),
      upstream: git(upstream, ['rev-parse', 'HEAD']).trim()
    },
    treeManifests: Object.fromEntries(
      Object.entries(trees).map(([key, tree]) => [
        key,
        { entries: Object.keys(tree).length, sha256: hash(JSON.stringify(tree)) }
      ])
    ),
    fileDeltaCounts: changed.reduce(
      (counts, row) => ({ ...counts, [row.classification]: (counts[row.classification] ?? 0) + 1 }),
      {}
    ),
    overlappingPaths: changed
      .filter((row) => row.classification === 'both_changed')
      .map((row) => row.path),
    surfaces,
    delta,
    updateDelta,
    docsDelta,
    upstreamIncrementalChangedPaths,
    reviewRequired,
    coverage,
    issues,
    docs,
    policySha256: hash(JSON.stringify(policy)),
    boundary:
      'Static declarations and source classification; not proof of API availability on every host or functional acceptance. both_changed is path overlap, not a merge-conflict count.'
  }
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'inventory.json'), `${JSON.stringify(facts, null, 2)}\n`)
  writeFileSync(join(output, 'file-delta.json.gz'), gzipSync(`${JSON.stringify(changed)}\n`))
  writeFileSync(join(output, 'policy.json'), `${JSON.stringify(policy, null, 2)}\n`)
  console.log(
    JSON.stringify(
      {
        output,
        refs: facts.refs,
        fileDeltaCounts: facts.fileDeltaCounts,
        coverage: coverage.length,
        issues,
        reviewRequired,
        upstream: {
          rpcDeclarations: surfaces.upstream.rpc.length,
          rpcNames: new Set(surfaces.upstream.rpc.map((r) => r.id)).size,
          cli: surfaces.upstream.cli.length,
          settings: surfaces.upstream.settings.length,
          agents: surfaces.upstream.agents.length
        },
        docs: docs ? { total: docs.total, retrieved: docs.retrieved } : null
      },
      null,
      2
    )
  )
  if (issues.length) {
    process.exitCode = 2
  } else if (reviewRequired) {
    process.exitCode = 3
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2))
}
