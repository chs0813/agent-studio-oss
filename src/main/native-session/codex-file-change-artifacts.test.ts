import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { codexFileChangeArtifactRefs } from './codex-file-change-artifacts'

const testRoots: string[] = []

function createTestRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'agent-studio-codex-artifact-'))
  testRoots.push(root)
  return root
}

afterEach(() => {
  for (const root of testRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true })
  }
})

describe('codexFileChangeArtifactRefs', () => {
  it('projects completed Codex file changes into content-addressed studio artifacts', () => {
    const cwd = createTestRoot()
    const path = join(cwd, 'result.json')
    const content = '{"status":"ok"}\n'
    writeFileSync(path, content)

    const references = codexFileChangeArtifactRefs(
      { agent: 'codex', sessionId: 'thread-1', cwd },
      {
        type: 'fileChange',
        id: 'patch-1',
        status: 'completed',
        changes: [{ path: 'result.json', kind: { type: 'add' }, diff: '+result' }]
      }
    )

    expect(references).toEqual([
      expect.objectContaining({
        schemaVersion: 1,
        kind: 'studio_file',
        scope: { kind: 'system', id: 'codex-session:thread-1' },
        uri: `file://${realpathSync(path)}`,
        mediaType: 'application/json',
        byteLength: Buffer.byteLength(content),
        sha256: `sha256:${createHash('sha256').update(content).digest('hex')}`
      })
    ])
    expect(references[0]?.refId).toMatch(/^codex-file:[a-f0-9]{24}$/)
  })

  it('uses the final move path and ignores deleted, failed, and out-of-workspace files', () => {
    const cwd = createTestRoot()
    const movedPath = join(cwd, 'moved.md')
    writeFileSync(movedPath, '# moved\n')
    const outsidePath = join(tmpdir(), 'agent-studio-outside-artifact.txt')
    writeFileSync(outsidePath, 'outside\n')

    const completed = codexFileChangeArtifactRefs(
      { agent: 'codex', sessionId: 'thread-2', cwd },
      {
        type: 'fileChange',
        id: 'patch-2',
        status: 'completed',
        changes: [
          {
            path: 'original.md',
            kind: { type: 'update', move_path: 'moved.md' },
            diff: 'rename'
          },
          { path: 'deleted.md', kind: { type: 'delete' }, diff: 'delete' },
          { path: outsidePath, kind: { type: 'add' }, diff: 'outside' }
        ]
      }
    )
    const failed = codexFileChangeArtifactRefs(
      { agent: 'codex', sessionId: 'thread-2', cwd },
      {
        type: 'fileChange',
        id: 'patch-3',
        status: 'failed',
        changes: [{ path: 'moved.md', kind: { type: 'add' }, diff: 'failed' }]
      }
    )

    expect(completed).toHaveLength(1)
    expect(completed[0]?.uri).toBe(`file://${realpathSync(movedPath)}`)
    expect(completed[0]?.mediaType).toBe('text/markdown')
    expect(failed).toEqual([])

    rmSync(outsidePath, { force: true })
  })
})
