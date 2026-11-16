// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { createWebAiVaultApi } from './web-ai-vault-api'

it('does not dispatch a desktop archive mutation from a web client', async () => {
  await expect(
    createWebAiVaultApi().setSessionArchived({
      agent: 'codex',
      sessionId: 'existing',
      codexHome: '/home/codex',
      filePath: '/home/codex/sessions/rollout.jsonl',
      executionHostId: 'runtime:remote',
      archived: true
    })
  ).rejects.toThrow('native_archive_host_unsupported')
})
