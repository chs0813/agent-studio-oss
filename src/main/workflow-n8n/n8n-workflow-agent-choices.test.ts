import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { isManagedAgentSystem } from '../../shared/managed-agent-types'
import { cleanups, fixture } from './n8n-native-host.fixture'

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
})
describe('workflow choices reuse native Agent binding admission', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy', 'opencode'] as const)(
    'requires an existing session, workspace and registered adapter for %s without sending',
    (system) => {
      expect(isManagedAgentSystem(system)).toBe(true)
      const f = fixture()
      cleanups.unshift(() => rmSync(f.directory, { recursive: true, force: true }))
      const adapter = f.adapters.get('grok')
      if (!adapter) {
        throw new Error('Fixture adapter missing')
      }
      f.adapters.set(system, adapter)
      f.updateAgent({ system })
      expect(f.host.workflowAgents()).toEqual([
        { id: 'stable-agent', displayName: 'Stable test', system, available: true }
      ])
      f.updateAgent({ providerSession: undefined })
      expect(f.host.workflowAgents()[0]?.available).toBe(false)
      f.updateAgent({
        providerSession: { key: 'conversation_id', id: 'original-session' },
        workspacePath: null
      })
      expect(f.host.workflowAgents()[0]?.available).toBe(false)
      f.updateAgent({ workspacePath: f.directory })
      f.adapters.delete(system)
      expect(f.host.workflowAgents()[0]?.available).toBe(false)
      expect(f.send).not.toHaveBeenCalled()
      expect(f.queue.findManagedRequest('stable-agent', 'unknown')).toBeNull()
    }
  )
  it('does not admit an agent without a native adapter', () => {
    expect(isManagedAgentSystem('gemini')).toBe(false)
  })
})
