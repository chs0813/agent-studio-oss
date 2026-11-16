import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { verifyCurrentArtifactRefs } from '../../config/scripts/easel-workflow-artifact-refs.mjs'

const sha = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`
test('current duplicate references are counted but byte changes fail even when JSON semantics agree', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'easel-current-refs-'))
  try {
    const file = join(workspace, 'result.json')
    writeFileSync(file, '{"value":1}')
    const bytes = readFileSync(file)
    const ref = { uri: pathToFileURL(file).href, sha256: sha(bytes), byteLength: bytes.length }
    assert.deepEqual(verifyCurrentArtifactRefs(workspace, [ref, ref]), {
      refs: 2,
      uniqueCurrentFiles: 1,
      duplicates: 1,
      stale: 0
    })
    writeFileSync(file, '{ "value": 1 }')
    assert.throws(() => verifyCurrentArtifactRefs(workspace, [ref]), /stale/)
    const changed = readFileSync(file)
    assert.throws(
      () => verifyCurrentArtifactRefs(workspace, [{ ...ref, sha256: sha(changed) }]),
      /stale/
    )
    assert.throws(() =>
      verifyCurrentArtifactRefs(workspace, [
        { ...ref, uri: pathToFileURL(join(workspace, 'missing')).href }
      ])
    )
    assert.throws(() =>
      verifyCurrentArtifactRefs(workspace, [{ ...ref, uri: 'https://example.com/result.json' }])
    )
    assert.throws(() => verifyCurrentArtifactRefs(workspace, undefined))
    assert.throws(() => verifyCurrentArtifactRefs(workspace, []))
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
})
test('a current file outside the workspace cannot certify a workflow reference', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'easel-contained-refs-'))
  const outside = mkdtempSync(join(tmpdir(), 'easel-outside-refs-'))
  try {
    const file = join(outside, 'result.json')
    writeFileSync(file, '{}')
    assert.throws(
      () =>
        verifyCurrentArtifactRefs(workspace, [
          { uri: pathToFileURL(file).href, sha256: sha(readFileSync(file)), byteLength: 2 }
        ]),
      /workspace/
    )
  } finally {
    rmSync(workspace, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})
