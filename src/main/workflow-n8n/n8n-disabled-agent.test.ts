import { afterEach, describe, expect, it } from 'vitest'
import { call, cleanups, connectionId, fixture, identity, request } from './n8n-native-host.fixture'
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
})
describe('n8n disabled Agent bridge', () => {
  it('rejects new work while preserving accepted task status and re-enabling the same identity', async () => {
    const f = fixture()
    await f.host.apply({ enabled: true, connectionId, port: 0 })
    const accepted = await call(f.host, '/tasks', request)
    expect(accepted.ok).toBe(true)
    f.updateAgent({ disabled: true })
    expect(f.host.workflowAgents()).toContainEqual(
      expect.objectContaining({ id: request.managedAgentId, available: false })
    )
    expect((await call(f.host, '/tasks/status', identity)).ok).toBe(true)
    expect((await call(f.host, '/tasks', request)).ok).toBe(true)
    const rejected = await call(f.host, '/tasks', { ...request, requestId: 'new-disabled' })
    expect(rejected.ok).toBe(false)
    expect(await rejected.text()).toContain('managed_agent_disabled')
    f.emitCompleted()
    f.updateAgent({ disabled: false })
    expect(f.host.workflowAgents()[0]?.available).toBe(true)
    expect((await call(f.host, '/tasks', { ...request, requestId: 're-enabled' })).ok).toBe(true)
  })
})
