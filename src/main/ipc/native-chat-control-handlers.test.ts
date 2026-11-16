import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkBuddyDesktopAdapter } from '../native-session/workbuddy-desktop-adapter'
import { registerNativeChatControlHandlers } from './native-chat-control-handlers'

const handlers = vi.hoisted(() => new Map<string, (_event: unknown, args: unknown) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (_event: unknown, args: unknown) => unknown) =>
      handlers.set(name, handler)
  }
}))

function handler(name: string) {
  const value = handlers.get(name)
  if (!value) {
    throw new Error(`Missing native control handler: ${name}`)
  }
  return value
}

describe('native control agent validation', () => {
  beforeEach(() => handlers.clear())

  it('retires the old unscoped approval inbox channel after migration to trusted pending actions', () => {
    registerNativeChatControlHandlers(new Map())
    expect(handlers.has('nativeChat:getPendingApprovals')).toBe(false)
    expect(handlers.has('nativeChat:respondApproval')).toBe(true)
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'])(
    'accepts registered native provider %s and preserves the original binding',
    async (agent) => {
      const adapter = createWorkBuddyDesktopAdapter()
      const snapshot = { options: [], commands: [], approvals: [] }
      const getControls = vi.spyOn(adapter, 'getSessionControls').mockResolvedValue(snapshot)
      const setControl = vi.spyOn(adapter, 'setSessionControl').mockResolvedValue(snapshot)
      registerNativeChatControlHandlers(new Map([[agent, adapter]]))
      const binding = {
        agent,
        sessionId: 'original-sid',
        sourceSessionId: 'private-parent',
        cwd: '/original/workspace'
      }
      expect(await handler('nativeChat:getControls')(null, { binding })).toBe(snapshot)
      expect(getControls).toHaveBeenCalledWith(binding)
      expect(
        await handler('nativeChat:setControl')(null, {
          binding,
          id: 'model',
          value: 'original-model'
        })
      ).toBe(snapshot)
      expect(setControl).toHaveBeenCalledWith(binding, 'model', 'original-model')
    }
  )

  it('rejects unregistered providers and empty session ids before adapter access', () => {
    const adapter = createWorkBuddyDesktopAdapter()
    const getControls = vi.spyOn(adapter, 'getSessionControls')
    registerNativeChatControlHandlers(new Map([['workbuddy', adapter]]))
    expect(() =>
      handler('nativeChat:getControls')(null, { binding: { agent: 'unknown', sessionId: 'sid' } })
    ).toThrow()
    expect(() =>
      handler('nativeChat:getControls')(null, { binding: { agent: 'workbuddy', sessionId: '' } })
    ).toThrow()
    expect(getControls).not.toHaveBeenCalled()
  })

  it('preserves the Room source identity through refresh, commands and approvals', async () => {
    const adapter = createWorkBuddyDesktopAdapter()
    const snapshot = { options: [], commands: [], approvals: [] }
    const refresh = vi.spyOn(adapter, 'refreshSessionControls').mockResolvedValue(snapshot)
    const command = vi.spyOn(adapter, 'runSessionCommand').mockResolvedValue(undefined)
    const approval = vi.spyOn(adapter, 'respondSessionApproval').mockResolvedValue(undefined)
    const acknowledge = vi.fn().mockResolvedValue(undefined)
    registerNativeChatControlHandlers(
      new Map([['workbuddy', Object.assign(adapter, { acknowledgeSessionApproval: acknowledge })]])
    )
    const binding = {
      agent: 'workbuddy',
      sessionId: 'room-child',
      sourceSessionId: 'private-parent',
      managedAgentId: 'stable-agent',
      cwd: '/original/workspace'
    }
    await handler('nativeChat:refreshControls')(null, { binding })
    await handler('nativeChat:runCommand')(null, { binding, command: 'compact', argument: 'now' })
    await handler('nativeChat:respondApproval')(null, {
      binding,
      requestId: 'approval',
      optionId: 'yes'
    })
    await handler('nativeChat:acknowledgeApproval')(null, { binding, requestId: 'approval' })
    expect(refresh).toHaveBeenCalledExactlyOnceWith(binding)
    expect(command).toHaveBeenCalledExactlyOnceWith(binding, 'compact', 'now')
    expect(approval).toHaveBeenCalledExactlyOnceWith(binding, 'approval', 'yes')
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith(binding, 'approval')
  })
})

it('uses explicit directory refresh and keeps ordinary reads separate', async () => {
  const adapter = createWorkBuddyDesktopAdapter()
  const controls = { options: [], commands: [], approvals: [] }
  const getControls = vi.spyOn(adapter, 'getSessionControls').mockResolvedValue(controls)
  const refreshControls = vi.spyOn(adapter, 'refreshSessionControls').mockResolvedValue(controls)
  registerNativeChatControlHandlers(new Map([['workbuddy', adapter]]))
  const binding = { agent: 'workbuddy', sessionId: 'original-sid', cwd: '/original' }
  await handler('nativeChat:getControls')(null, { binding })
  expect(refreshControls).not.toHaveBeenCalled()
  await handler('nativeChat:refreshControls')(null, { binding })
  expect(refreshControls).toHaveBeenCalledExactlyOnceWith(binding)
  expect(getControls).toHaveBeenCalledOnce()
  expect(() =>
    handler('nativeChat:refreshControls')(null, { binding: { agent: 'unknown', sessionId: 'sid' } })
  ).toThrow()
})

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw'])(
  'reuses %s native reads when no separate refresh is needed',
  async (agent) => {
    const adapter = createWorkBuddyDesktopAdapter()
    const getControls = vi
      .spyOn(adapter, 'getSessionControls')
      .mockResolvedValue({ options: [], commands: [], approvals: [] })
    const fallbackAdapter = {
      ...adapter,
      getSessionControls: getControls,
      resume: adapter.resume.bind(adapter),
      send: adapter.send.bind(adapter),
      abort: adapter.abort.bind(adapter),
      onEvent: adapter.onEvent.bind(adapter),
      close: adapter.close.bind(adapter)
    }
    registerNativeChatControlHandlers(new Map([[agent, fallbackAdapter]]))
    const binding = { agent, sessionId: 'original-sid', cwd: '/original' }
    await handler('nativeChat:refreshControls')(null, { binding })
    expect(getControls).toHaveBeenCalledExactlyOnceWith(binding)
  }
)

describe('Antigravity conversations from its own app or CLI', () => {
  beforeEach(() => handlers.clear())

  it('shows no session controls instead of asking the ACP server for a session it cannot load', async () => {
    const adapter = createWorkBuddyDesktopAdapter()
    const getControls = vi
      .spyOn(adapter, 'getSessionControls')
      .mockResolvedValue({ options: [], commands: [], approvals: [] })
    const dir = mkdtempSync(join(tmpdir(), 'agy-controls-'))
    const sessionId = 'cli-only-session'
    try {
      const logs = join(dir, 'antigravity', 'brain', sessionId, '.system_generated', 'logs')
      mkdirSync(logs, { recursive: true })
      writeFileSync(join(logs, 'transcript.jsonl'), '')
      vi.stubEnv('GEMINI_HOME', dir)
      registerNativeChatControlHandlers(new Map([['antigravity', adapter]]))
      const binding = { agent: 'antigravity', sessionId }
      expect(await handler('nativeChat:getControls')(null, { binding })).toBeNull()
      expect(
        await handler('nativeChat:setControl')(null, { binding, id: 'model', value: 'x' })
      ).toBeNull()
      expect(getControls).not.toHaveBeenCalled()
      await handler('nativeChat:getControls')(null, {
        binding: { agent: 'antigravity', sessionId: 'acp-session' }
      })
      expect(getControls).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllEnvs()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
