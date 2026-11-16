import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { codexMessageFileArtifactRefs } from './codex-message-file-artifacts'
import { codexNotificationEvent } from './codex-app-server-protocol'

const roots: string[] = []
function workspace(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agent-studio-codex-message-artifact-')))
  roots.push(root)
  return root
}
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

it('registers command-produced files from a completed reply through the native protocol', () => {
  const cwd = workspace()
  const path = join(cwd, 'generated.png')
  writeFileSync(path, 'image-output')
  const binding = { agent: 'codex', sessionId: 'thread-image', cwd } as const
  const event = codexNotificationEvent(
    {
      method: 'item/completed',
      params: {
        turnId: 'turn-image',
        item: {
          type: 'agentMessage',
          id: 'reply-image',
          phase: 'final_answer',
          text: `[image](${pathToFileURL(path).href})`
        }
      }
    },
    binding,
    'turn-image',
    new Map()
  )
  expect(event?.artifactRefs).toEqual([
    expect.objectContaining({
      kind: 'studio_file',
      mediaType: 'image/png',
      byteLength: 12,
      sha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      scope: { kind: 'system', id: 'codex-session:thread-image' }
    })
  ])
  expect(event?.lifecycle).toMatchObject({ state: 'working', turnId: 'turn-image' })
  expect(event?.message).toMatchObject({
    id: 'reply-image',
    role: 'assistant',
    phase: 'final_answer',
    turnId: 'turn-image',
    blocks: [{ type: 'text', text: `[image](${pathToFileURL(path).href})` }]
  })
})

it('keeps missing, remote, and escaping links out of the artifact owner', () => {
  const cwd = workspace()
  const outside = join(workspace(), 'private.txt')
  writeFileSync(outside, 'outside')
  symlinkSync(outside, join(cwd, 'escape.txt'))
  const refs = codexMessageFileArtifactRefs(
    { agent: 'codex', sessionId: 'thread', cwd },
    {
      type: 'agentMessage',
      id: 'reply',
      text:
        `[outside](${outside}) [symlink](escape.txt) [missing](missing.png) ` +
        '[remote](https://example.com/output.png) [bad](file://%invalid)'
    }
  )
  expect(refs).toEqual([])
})

it('accepts relative and spaced local paths once, and ignores commentary and malformed items', () => {
  const cwd = workspace()
  writeFileSync(join(cwd, 'my output.json'), '{}')
  const binding = { agent: 'codex', sessionId: 'thread', cwd } as const
  const item = {
    type: 'agentMessage',
    id: 'reply',
    text: '[metadata](<my output.json>) [duplicate](<my output.json>)'
  }
  expect(codexMessageFileArtifactRefs(binding, item)).toHaveLength(1)
  expect(codexMessageFileArtifactRefs(binding, { ...item, phase: 'commentary' })).toEqual([])
  expect(codexMessageFileArtifactRefs(binding, { ...item, type: 'commandExecution' })).toEqual([])
  expect(codexMessageFileArtifactRefs(binding, { ...item, id: null })).toEqual([])
})

it('collects every file in a 46-output media delivery while bounding reply work', () => {
  const cwd = workspace()
  const paths = Array.from({ length: 80 }, (_, index) => `output-${index}.mp4`)
  for (const path of paths) {
    writeFileSync(join(cwd, path), `media-${path}`)
  }
  const binding = { agent: 'codex', sessionId: 'thread-video', cwd } as const
  const item = (selected: string[]) => ({
    type: 'agentMessage',
    id: 'reply-video',
    phase: 'final_answer',
    text: selected.map((path) => `[${path}](${path})`).join('\n')
  })
  const delivered = codexMessageFileArtifactRefs(binding, item(paths.slice(0, 46)))
  expect(delivered).toHaveLength(46)
  expect(delivered.map((ref) => ref.uri)).toEqual(
    paths.slice(0, 46).map((path) => pathToFileURL(join(cwd, path)).href)
  )
  expect(codexMessageFileArtifactRefs(binding, item(paths))).toHaveLength(64)
})

it.each(['claude', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
  'leaves the %s adapter ownership unchanged',
  (agent) => {
    const cwd = workspace()
    writeFileSync(join(cwd, 'output.mp4'), 'media')
    expect(
      codexMessageFileArtifactRefs(
        { agent, sessionId: 'other-system', cwd },
        { type: 'agentMessage', id: 'reply', text: '[video](output.mp4)' }
      )
    ).toEqual([])
  }
)
