import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { GrokAcpSessionAdapter } from './grok-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'
import type { NativeSessionSpawn } from './native-session-process'

function childWithNativeModels() {
  const child = new OpenClawAcpTestChild()
  const write = child.stdin.write
  child.stdin.write = (line) => {
    const frame = z
      .object({
        id: z.string(),
        method: z.string(),
        params: z.record(z.string(), z.unknown()).optional()
      })
      .parse(JSON.parse(line))
    if (frame.method !== 'session/load' && frame.method !== 'session/set_config_option') {
      return write(line)
    }
    child.requests.push({ method: frame.method, params: frame.params ?? {} })
    queueMicrotask(() =>
      child.stdout.emit(
        'data',
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: frame.id,
          result: {
            configOptions: [
              {
                id: 'model',
                name: 'Model',
                category: 'model',
                type: 'select',
                currentValue: frame.method === 'session/load' ? 'original' : frame.params?.value,
                options: [
                  { value: 'original', name: 'Original' },
                  { value: 'selected', name: 'Selected' }
                ]
              }
            ]
          }
        })}\n`
      )
    )
    return true
  }
  return child
}

describe('Grok native control continuity', () => {
  it('restores the selected model via ACP when permissions restart the same native session', async () => {
    const children: OpenClawAcpTestChild[] = []
    const spawn = vi.fn<NativeSessionSpawn>(() => {
      const child = childWithNativeModels()
      children.push(child)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This existing fixture supplies the child process members used by ACP.
      return child as never
    })
    const adapter = new GrokAcpSessionAdapter({
      spawnProcess: spawn,
      resolveSessionModel: () => 'original'
    })
    const binding = {
      agent: 'grok',
      sessionId: 'same-session',
      model: 'original',
      cwd: '/tmp'
    } as const
    try {
      await adapter.getSessionControls(binding)
      await adapter.setSessionControl(binding, 'model', 'selected')
      const snapshot = await adapter.setSessionControl(binding, 'permissionMode', 'plan')
      expect(snapshot.reportedModel).toBeUndefined()
      expect(snapshot.options.find((option) => option.id === 'model')?.kind).toMatchObject({
        currentValue: 'selected'
      })
      expect(children).toHaveLength(2)
      expect(children[0]?.killed).toBe(true)
      expect(children[1]?.requests).toContainEqual({
        method: 'session/set_config_option',
        params: { sessionId: 'same-session', configId: 'model', value: 'selected' }
      })
    } finally {
      await adapter.close()
    }
  })
})
