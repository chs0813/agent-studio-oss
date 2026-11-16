import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { NativeCliSessionAdapter } from './native-cli-session'

it.skipIf(process.env.ORCA_REAL_CLAUDE_NATIVE_STREAM !== '1')(
  'emits progressive assistant messages through the Studio native adapter',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'studio-native-stream-'))
    const adapter = new NativeCliSessionAdapter('claude')
    try {
      const created = await adapter.createSession({ agent: 'claude', sessionId: '', cwd })
      const binding = {
        agent: 'claude' as const,
        sessionId: created.runtimeSessionId,
        cwd,
        model: 'agent-gateway-auto'
      }
      const assistantFrames: string[] = []
      let cancelWait = (): void => undefined
      const completed = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Studio native stream timed out')), 90_000)
        cancelWait = () => clearTimeout(timer)
        adapter.onEvent((event) => {
          if (event.binding.sessionId !== binding.sessionId) {
            return
          }
          const text = event.message?.blocks
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('')
          if (event.message?.role === 'assistant' && text) {
            assistantFrames.push(text)
          }
          if (event.lifecycle?.state === 'completed' || event.lifecycle?.state === 'interrupted') {
            clearTimeout(timer)
            if (event.lifecycle.state === 'completed') {
              resolve()
            } else {
              reject(new Error(event.error ?? 'Studio native stream interrupted'))
            }
          }
        })
      })
      try {
        await adapter.send(binding, 'Explain river meanders in four short paragraphs. No tools.')
        await completed
      } finally {
        cancelWait()
      }
      expect(new Set(assistantFrames).size).toBeGreaterThan(1)
    } finally {
      await adapter.close()
      await rm(cwd, { recursive: true, force: true })
    }
  },
  120_000
)
