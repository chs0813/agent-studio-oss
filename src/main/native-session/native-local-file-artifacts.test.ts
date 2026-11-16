import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

import {
  nativeLocalFileArtifactMatches,
  nativeLocalFileArtifactRef
} from './native-local-file-artifacts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('nativeLocalFileArtifactRef', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
    'publishes original audio/video exports with real byte proof for %s',
    (agent) => {
      const cwd = testRoot()
      for (const [extension, mediaType] of [
        ['wav', 'audio/wav'],
        ['mp3', 'audio/mpeg'],
        ['m4a', 'audio/mp4'],
        ['aac', 'audio/aac'],
        ['flac', 'audio/flac'],
        ['mp4', 'video/mp4'],
        ['mkv', 'video/x-matroska'],
        ['mov', 'video/quicktime'],
        ['srt', 'application/x-subrip'],
        ['ass', 'text/x-ssa'],
        ['ssa', 'text/x-ssa'],
        ['vtt', 'text/vtt']
      ]) {
        const filename = `export.${extension.toUpperCase()}`
        const body = Buffer.from([0, 17, 32, 255])
        writeFileSync(join(cwd, filename), body)
        const artifact = nativeLocalFileArtifactRef({
          binding: { agent, sessionId: 'test-session', cwd },
          rawPath: filename,
          sourceId: 'workflow:audio-editing'
        })
        expect(artifact).toMatchObject({
          kind: 'studio_file',
          mediaType,
          byteLength: body.length,
          sha256: `sha256:${createHash('sha256').update(body).digest('hex')}`
        })
      }
    }
  )
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
    'publishes counted plain-text drafts with their text media type for %s',
    (agent) => {
      const cwd = testRoot()
      const body = '文案正文\n299元，4节课。'
      for (const filename of ['draft.txt', 'draft.TXT']) {
        writeFileSync(join(cwd, filename), body)
        const artifact = nativeLocalFileArtifactRef({
          binding: { agent, sessionId: 'test-session', cwd },
          rawPath: filename,
          sourceId: 'workflow:copywriting'
        })
        expect(artifact).toMatchObject({
          kind: 'studio_file',
          mediaType: 'text/plain',
          byteLength: Buffer.byteLength(body),
          sha256: `sha256:${createHash('sha256').update(body).digest('hex')}`
        })
      }
    }
  )
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
    'preserves SVG media type and real file proof for %s',
    (agent) => {
      const cwd = testRoot()
      const body = '<svg xmlns="http://www.w3.org/2000/svg"><text>内容生产流程</text></svg>'
      writeFileSync(join(cwd, 'infographic.SVG'), body)
      const artifact = nativeLocalFileArtifactRef({
        binding: { agent, sessionId: 'test-session', cwd },
        rawPath: 'infographic.SVG',
        sourceId: 'workflow:infographic'
      })
      expect(artifact).toMatchObject({
        kind: 'studio_file',
        mediaType: 'image/svg+xml',
        byteLength: Buffer.byteLength(body),
        sha256: `sha256:${createHash('sha256').update(body).digest('hex')}`
      })
      if (!artifact) {
        throw new Error('Expected the workspace SVG artifact')
      }
      expect(nativeLocalFileArtifactMatches(artifact)).toBe(true)
      writeFileSync(join(cwd, 'infographic.SVG'), `${body}modified`)
      expect(nativeLocalFileArtifactMatches(artifact)).toBe(false)
    }
  )

  it('materializes only an existing declared file inside the provider working directory', () => {
    const cwd = testRoot()
    mkdirSync(join(cwd, 'reports'))
    writeFileSync(join(cwd, 'reports', 'answer.txt'), 'verified\n')

    const artifact = nativeLocalFileArtifactRef({
      binding: { agent: 'codex', sessionId: 'test-session', cwd },
      rawPath: 'reports/answer.txt',
      sourceId: 'workflow:task'
    })

    expect(artifact).toMatchObject({
      kind: 'studio_file',
      scope: { kind: 'system', id: 'codex-session:test-session' },
      byteLength: 9,
      sha256: `sha256:${createHash('sha256').update('verified\n').digest('hex')}`
    })
    expect(artifact?.uri).toMatch(/\/reports\/answer\.txt$/)
    expect(nativeLocalFileArtifactMatches(artifact!)).toBe(true)
    writeFileSync(join(cwd, 'reports', 'answer.txt'), 'tampered\n')
    expect(nativeLocalFileArtifactMatches(artifact!)).toBe(false)
  })

  it('gives directory aliases one artifact identity without rewriting the provider cwd', () => {
    const root = testRoot()
    const directory = join(root, 'workspace')
    const alias = join(root, 'workspace-alias')
    mkdirSync(directory)
    writeFileSync(join(directory, 'answer.txt'), 'verified')
    symlinkSync(realpathSync(directory), alias, 'junction')
    const uri = pathToFileURL(realpathSync(join(directory, 'answer.txt'))).href

    for (const cwd of [directory, alias, realpathSync(directory)]) {
      const binding = { agent: 'codex', sessionId: 'original-session', cwd } as const
      for (const rawPath of [
        'answer.txt',
        join(alias, 'answer.txt'),
        join(directory, 'answer.txt')
      ]) {
        const artifact = nativeLocalFileArtifactRef({
          binding,
          rawPath,
          sourceId: 'workflow:task',
          allowAbsolute: true
        })
        expect(artifact?.uri).toBe(uri)
        expect(binding.cwd).toBe(cwd)
        if (!artifact) {
          throw new Error('Expected the aliased workspace artifact')
        }
        expect(nativeLocalFileArtifactMatches(artifact)).toBe(true)
      }
    }
  })

  it('rejects absolute, traversal, symlink escape, absent, and oversized declarations', () => {
    const cwd = testRoot()
    const outside = testRoot()
    const outsideFile = join(outside, 'secret.txt')
    writeFileSync(outsideFile, 'secret')
    symlinkSync(outsideFile, join(cwd, 'escape.txt'))
    const oversized = join(cwd, 'oversized.txt')
    writeFileSync(oversized, '')
    truncateSync(oversized, 16 * 1024 * 1024 + 1)
    const binding = { agent: 'codex' as const, sessionId: 'test-session', cwd }
    for (const rawPath of [
      outsideFile,
      '../secret.txt',
      'escape.txt',
      'missing.txt',
      'oversized.txt'
    ]) {
      expect(nativeLocalFileArtifactRef({ binding, rawPath, sourceId: 'workflow:task' })).toBeNull()
    }
  })
})

function testRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'agent-studio-local-artifact-'))
  roots.push(root)
  return root
}
