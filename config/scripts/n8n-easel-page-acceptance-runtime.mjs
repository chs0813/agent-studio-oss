import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createEaselLiveWorkflowProvider } from './n8n-easel-live-provider-fixture.ts'

/** Reuses the retained test Agent and original scenario in an owned session/workspace. */
export async function prepareEaselPageAcceptanceRuntime(directory) {
  const provider = await createEaselLiveWorkflowProvider(directory)
  const adapter = {
    ...provider.adapter,
    readHistory: async (binding) => {
      assert.equal(binding.sessionId, provider.binding.sessionId)
      assert.equal(binding.cwd, provider.binding.cwd)
      return (await provider.readOutput()).messages
    }
  }
  return {
    // Page admission requires a bound conversation; the isolated source host owns this tab ID.
    agent: { ...provider.agent, tabId: `easel-page-${provider.binding.sessionId}` },
    adapters: new Map([['codex', adapter]]),
    source: provider.source,
    verify: () => provider.verify(),
    observation: () => ({ sends: provider.sends(), live: provider.live }),
    close: async () => {
      await provider.close()
      writeFileSync(
        join(directory, 'easel-provider-closed.json'),
        JSON.stringify({
          closed: true,
          sends: provider.sends()
        }),
        { mode: 0o600 }
      )
    }
  }
}
