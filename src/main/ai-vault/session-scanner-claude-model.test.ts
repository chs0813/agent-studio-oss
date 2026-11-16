import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { scanAiVaultSessions } from './session-scanner'
import { isolatedScanRoots, writeJsonlFile } from './session-scanner-test-fixtures'

let tempRoots: string[] = []
afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

it('keeps the last real model when an API error adds a <synthetic> reply', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-ai-vault-claude-model-'))
  tempRoots.push(root)
  const roots = isolatedScanRoots(root)
  const row = (type: string, model: string | null, minute: number) => ({
    type,
    sessionId: 'model',
    timestamp: `2026-05-01T10:0${minute}:00.000Z`,
    cwd: '/tmp/claude',
    message:
      type === 'user'
        ? { role: 'user', content: 'hello' }
        : { role: 'assistant', model, content: [{ type: 'text', text: 'hi' }] }
  })
  await writeJsonlFile(join(roots.claudeProjectsDir, 'project', 'model.jsonl'), [
    row('user', null, 0),
    row('assistant', 'claude-haiku-5-5', 1),
    row('assistant', '<synthetic>', 2)
  ])

  const result = await scanAiVaultSessions({ ...roots, platform: 'darwin' })

  expect(result.sessions.map((session) => session.model)).toEqual(['claude-haiku-5-5'])
})
