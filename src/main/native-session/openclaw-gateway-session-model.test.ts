import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'
import { spawnNativeSessionProcess } from './native-session-process'
import {
  clearOpenClawGatewayThinking,
  patchOpenClawGatewaySessionModel
} from './openclaw-gateway-session-model'

vi.mock('./native-session-process', () => ({ spawnNativeSessionProcess: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const patch = {
  command: 'openclaw-test',
  cwd: '/isolated-studio-report',
  sessionKey: 'agent:main:report-session',
  model: 'requested-alias',
  timeoutMs: 1_000
}

function response(value: unknown) {
  const child = new OpenClawAcpTestChild()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture provides stdout, stderr, kill and close/error events read by the Gateway subprocess boundary.
  vi.mocked(spawnNativeSessionProcess).mockReturnValueOnce(child as never)
  const promise = patchOpenClawGatewaySessionModel(patch)
  child.stdout.emit('data', Buffer.from(JSON.stringify(value)))
  child.emit('close', 0, null)
  return promise
}

describe('OpenClaw sessions.patch reported resolution', () => {
  it('maps adaptive to clearing only the native thinking override', async () => {
    const child = new OpenClawAcpTestChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements the subprocess streams and lifecycle used by this boundary.
    vi.mocked(spawnNativeSessionProcess).mockReturnValueOnce(child as never)
    const promise = clearOpenClawGatewayThinking(patch)
    const args = vi.mocked(spawnNativeSessionProcess).mock.calls[0]?.[1] ?? []
    const index = args.indexOf('--params')
    expect(JSON.parse(args[index + 1] ?? '{}')).toEqual({
      key: patch.sessionKey,
      thinkingLevel: null
    })
    child.stdout.emit('data', Buffer.from(JSON.stringify({ ok: true, key: patch.sessionKey })))
    child.emit('close', 0, null)
    await promise
  })
  it('returns trimmed Gateway fields rather than the requested alias', async () => {
    await expect(
      response({
        ok: true,
        key: patch.sessionKey,
        resolved: { model: ' auto ', modelProvider: ' agent-gateway ' }
      })
    ).resolves.toEqual({ model: 'auto', modelProvider: 'agent-gateway' })
  })

  it.each([
    undefined,
    null,
    {},
    { model: '', modelProvider: '  ' },
    { model: 42, modelProvider: {} }
  ])('keeps missing or malformed resolution %j unknown', async (resolved) => {
    await expect(response({ ok: true, key: patch.sessionKey, resolved })).resolves.toEqual({
      model: null,
      modelProvider: null
    })
  })

  it.each([null, [], { ok: false, key: patch.sessionKey }, { ok: true, key: 'other-session' }])(
    'rejects an invalid acknowledgement (%j)',
    async (value) => {
      await expect(response(value)).rejects.toThrow('invalid result')
    }
  )
})
