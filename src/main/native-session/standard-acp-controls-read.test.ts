import { describe, expect, it, vi } from 'vitest'
import type { StandardAcpBridge } from './standard-acp-bridge'
import { readStandardAcpControls } from './standard-acp-controls-read'

const binding = { agent: 'antigravity', sessionId: 'agy-1', cwd: '/tmp/a' } as const

function fakeBridge(busy = false) {
  const snapshot = { options: [], commands: [] }
  const bridge = {
    isBusy: () => busy,
    isQuarantined: () => false,
    hasBrowserIdentity: () => true,
    tools: undefined,
    resume: vi.fn(async () => undefined),
    controls: { read: () => snapshot }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the read only touches the members this fake supplies.
  return { bridge: bridge as unknown as StandardAcpBridge, resume: bridge.resume, snapshot }
}

describe('readStandardAcpControls', () => {
  it('reads the bridge a send is opening instead of replacing it', async () => {
    const { bridge, resume, snapshot } = fakeBridge()
    const bridges = new Map<string, StandardAcpBridge>()
    const pending = Promise.resolve().then(() => {
      bridges.set(binding.sessionId, bridge)
      return bridge
    })
    const open = vi.fn(async () => bridge)
    const read = await readStandardAcpControls(binding, {
      agent: 'antigravity',
      bridges,
      opening: new Map([[binding.sessionId, pending]]),
      writing: new Set([binding.sessionId]),
      current: () => true,
      open
    })
    expect(read).toBe(snapshot)
    expect(open).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
  })

  it('reports busy rather than opening while a send holds a session with no bridge yet', async () => {
    const open = vi.fn(async () => fakeBridge().bridge)
    await expect(
      readStandardAcpControls(binding, {
        agent: 'antigravity',
        bridges: new Map(),
        opening: new Map(),
        writing: new Set([binding.sessionId]),
        current: () => true,
        open
      })
    ).rejects.toThrow('native_session_busy')
    expect(open).not.toHaveBeenCalled()
  })

  it('opens and resumes an idle session nobody holds', async () => {
    const { bridge, resume } = fakeBridge()
    await readStandardAcpControls(binding, {
      agent: 'antigravity',
      bridges: new Map(),
      opening: new Map(),
      writing: new Set(),
      current: () => true,
      open: async () => bridge
    })
    expect(resume).toHaveBeenCalledOnce()
  })
})
