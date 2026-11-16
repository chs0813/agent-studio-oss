import { afterEach, expect, it, vi } from 'vitest'
import type { MethodHandler } from './dispatcher'
import { registerRelayNativeArchiveHandler } from './ai-vault-native-archive-handler'
import { configuredAdditionalCodexHomePaths } from '../main/ai-vault/cached-session-list'

afterEach(() => vi.unstubAllEnvs())

it('maps the original CODEX_HOME to the shared source and validation owner', () => {
  vi.stubEnv('CODEX_HOME', '/original/native-codex')
  fixture()
  expect(configuredAdditionalCodexHomePaths()).toEqual(['/original/native-codex'])
  vi.stubEnv('CODEX_HOME', '')
  expect(configuredAdditionalCodexHomePaths()).toEqual([])
})

function fixture() {
  let handler: MethodHandler | undefined
  const archive = vi.fn().mockResolvedValue({ sessionId: 'native', providerArchived: true })
  registerRelayNativeArchiveHandler(
    {
      onRequest: (_name, execute) => {
        handler = execute
      }
    },
    archive
  )
  if (!handler) {
    throw new Error('native archive method not registered')
  }
  return { handler, archive }
}

const context = { clientId: 1, isStale: () => false }
const common = { sessionId: 'native', filePath: '/original/source', archived: true }

it.each(['codex', 'openclaw', 'hermes', 'workbuddy'] as const)(
  'uses the actual relay owner for %s',
  async (agent) => {
    const { handler, archive } = fixture()
    const params = {
      ...common,
      agent,
      codexHome: '/original/codex',
      executionHostId: 'runtime:other'
    }
    await handler(params, context)
    expect(archive).toHaveBeenCalledOnce()
    expect(archive).toHaveBeenCalledWith(
      expect.objectContaining({ agent, executionHostId: 'local' })
    )
  }
)

it.each(['claude', 'grok', 'opencode'])('does not invent a native writer for %s', async (agent) => {
  const { handler, archive } = fixture()
  await expect(handler({ ...common, agent }, context)).rejects.toThrow()
  expect(archive).not.toHaveBeenCalled()
})

it('does not start a mutation for an already cancelled request', async () => {
  const { handler, archive } = fixture()
  const controller = new AbortController()
  controller.abort()
  await expect(
    handler({ ...common, agent: 'openclaw' }, { ...context, signal: controller.signal })
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(archive).not.toHaveBeenCalled()
})

it('propagates the original owner error without retry', async () => {
  const { handler, archive } = fixture()
  archive.mockRejectedValue(new Error('native owner busy'))
  await expect(handler({ ...common, agent: 'openclaw' }, context)).rejects.toThrow(
    'native owner busy'
  )
  expect(archive).toHaveBeenCalledOnce()
})
