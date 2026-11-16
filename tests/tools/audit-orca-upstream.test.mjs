import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compareTrees,
  extractFile,
  classify,
  surfaceDelta,
  compiler
} from './audit-orca-upstream.mjs'

const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')

const ts = compiler()
const policy = JSON.parse(
  readFileSync(
    new URL('../../docs/reference/orca-native-capability-policy.json', import.meta.url),
    'utf8'
  )
)

test('three-way inventory retains additions, removals, convergence and mode changes', () => {
  const base = {
    same: 'a',
    upstream: 'a',
    studio: 'a',
    overlap: 'a',
    deleted: 'a',
    bothDelete: 'a',
    mode: '100644 blob a'
  }
  const local = {
    same: 'a',
    upstream: 'a',
    studio: 'b',
    overlap: 'b',
    deleted: 'a',
    newLocal: 'x',
    mode: '100755 blob a'
  }
  const upstream = {
    same: 'a',
    upstream: 'b',
    studio: 'a',
    overlap: 'c',
    newUpstream: 'x',
    mode: '100644 blob a'
  }
  const rows = compareTrees(base, local, upstream)
  assert.equal(rows.find((r) => r.path === 'overlap').classification, 'both_changed')
  assert.equal(rows.find((r) => r.path === 'deleted').upstream, null)
  assert.equal(rows.find((r) => r.path === 'bothDelete').classification, 'converged')
  assert.equal(rows.find((r) => r.path === 'mode').classification, 'studio_only')
  assert.equal(rows.find((r) => r.path === 'newUpstream').classification, 'upstream_only')
  assert.equal(
    rows.some((r) => r.path === 'same'),
    false
  )
})

test('AST extraction ignores comments and unrelated named objects, flags dynamic names', () => {
  const text = `// defineMethod({name:'fake',handler:()=>0})
  const a={name:'label'};
  const b=defineMethod({name:'orchestration.taskCreate',params:Schema,handler:()=>0});
  const c=defineStreamingMethod({name:dynamicName,handler:()=>0});`
  const result = extractFile(ts, 'src/main/runtime/rpc/methods/demo.ts', text)
  assert.deepEqual(
    result.rpc.map((r) => r.id),
    ['orchestration.taskCreate']
  )
  assert.equal(result.rpc[0].paramsExpression, 'Schema')
  assert.equal(result.unresolved.length, 1)
})

test('CLI command path is an exact string tuple, not its summary or flags', () => {
  const result = extractFile(
    ts,
    'src/cli/specs/demo.ts',
    `const a=[{path:['orchestration','worker-start'],summary:'Start worker'},{path:[prefix,'send']}];`
  )
  assert.equal(result.cli[0].id, 'orchestration worker-start')
  assert.equal(result.unresolved.length, 1)
})

test('both old union and newer const-array navigation contracts are visible', () => {
  const result = extractFile(
    ts,
    'navigation.ts',
    `type Old='a'|'b'; const NAV=['c','d'] as const; type New=(typeof NAV)[number];`
  )
  assert.deepEqual(result.unions.Old, ['a', 'b'])
  assert.deepEqual(result.arrays.NAV, ['c', 'd'])
})

test('invalid source does not silently count as fully scanned', () => {
  assert.ok(
    extractFile(ts, 'broken.ts', 'const = ;').unresolved.some((r) => r.kind === 'parse_error')
  )
})

test('a newly introduced native surface cannot silently receive a default classification', () => {
  assert.deepEqual(classify(policy, 'rpc', { id: 'newDomain.newMethod' }), [])
  assert.deepEqual(classify(policy, 'agents', 'future-agent'), [])
  assert.deepEqual(classify(policy, 'settings', 'future-settings'), [])
  assert.deepEqual(classify(policy, 'rpc', { id: 'orchestration.taskCreate' }), ['orchestration'])
  assert.deepEqual(classify(policy, 'agents', 'grok'), ['agents'])
})

test('surface delta detects removed legacy CLI and deduplicates host-specific RPC declarations', () => {
  const result = surfaceDelta(
    [{ id: 'run' }, { id: 'markdown.read' }, { id: 'markdown.read' }],
    [{ id: 'run-create' }, { id: 'markdown.read' }]
  )
  assert.deepEqual(result, { added: ['run-create'], removed: ['run'], modified: [] })
})

test('known RPC names still require review when their definitions change', () => {
  const before = extractFile(
    ts,
    'src/main/runtime/rpc/methods/demo.ts',
    "const a={name:'orchestration.taskCreate',handler:()=>0}"
  )
  const after = extractFile(
    ts,
    'src/main/runtime/rpc/methods/demo.ts',
    "const a={name:'orchestration.taskCreate',handler:()=>1}"
  )
  assert.deepEqual(surfaceDelta(before.rpc, after.rpc), {
    added: [],
    removed: [],
    modified: ['orchestration.taskCreate']
  })
})

test('capability domain ids are unique and every named surface references a declared domain', () => {
  const ids = policy.domains.map((d) => d.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const set of Object.values(policy.namedSurfaces)) {
    for (const id of Object.values(set)) {
      assert.ok(ids.includes(id))
    }
  }
})

test('official documentation updates remain visible even when URLs do not change', () => {
  const before = [{ id: 'https://www.onorca.dev/docs/cli/orchestration', definitionSha256: 'old' }]
  const after = [{ id: 'https://www.onorca.dev/docs/cli/orchestration', definitionSha256: 'new' }]
  assert.deepEqual(surfaceDelta(before, after), {
    added: [],
    removed: [],
    modified: [before[0].id]
  })
})
