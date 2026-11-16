import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { GrokAcpSessionAdapter } from './grok-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function fixture(model: unknown = 'agent-gateway/auto') {
  const root = mkdtempSync(join(tmpdir(), 'orca-grok-persisted-model-'))
  roots.push(root)
  vi.stubEnv('GROK_HOME', root)
  const cwd = join(root, 'workspace')
  const sessionId = 'persisted-grok-session'
  const summaryDir = join(root, 'sessions', encodeURIComponent(cwd), sessionId)
  mkdirSync(cwd)
  mkdirSync(summaryDir, { recursive: true })
  const summaryPath = join(summaryDir, 'summary.json')
  writeFileSync(
    summaryPath,
    JSON.stringify({ info: { id: sessionId, cwd }, current_model_id: model })
  )
  const binding: NativeSessionBinding = {
    agent: 'grok',
    sessionId,
    cwd,
    model: 'agent-gateway-auto'
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing ACP child fixture implements the process streams and lifecycle consumed by GrokAcpTransport.
  const spawnProcess = vi.fn(() => new OpenClawAcpTestChild() as never)
  return { binding, spawnProcess, summaryPath }
}

describe('Grok persisted model binding after adapter restart', () => {
  it('uses the persisted Auto model for a tier mismatch on the first post-restart send', async () => {
    const { binding, spawnProcess } = fixture()
    const beforeRestart = new GrokAcpSessionAdapter({ spawnProcess })
    await beforeRestart.sendWithReceipt(binding, 'first')
    await beforeRestart.close()
    const afterRestart = new GrokAcpSessionAdapter({ spawnProcess })
    const beforeSend = vi.fn()
    try {
      await expect(
        afterRestart.sendWithReceipt({ ...binding, model: 'grok-other' }, 'blocked', { beforeSend })
      ).resolves.toBeDefined()
      expect(beforeSend).toHaveBeenCalledOnce()
      expect(spawnProcess).toHaveBeenCalledTimes(2)
    } finally {
      await afterRestart.close()
    }
  })

  it.each([undefined, {}, ''])(
    'rejects unverifiable persisted model %s before spawning',
    async (model) => {
      const { binding, spawnProcess, summaryPath } = fixture(model)
      if (model === undefined) {
        writeFileSync(
          summaryPath,
          JSON.stringify({ info: { id: binding.sessionId, cwd: binding.cwd } })
        )
      }
      const adapter = new GrokAcpSessionAdapter({ spawnProcess })
      try {
        await expect(adapter.send(binding, 'blocked')).rejects.toThrow(
          'grok_model_binding_unverifiable'
        )
        expect(spawnProcess).not.toHaveBeenCalled()
      } finally {
        await adapter.close()
      }
    }
  )

  it.each(['{', 'null', '[]'])(
    'rejects a corrupt summary %s without submitting',
    async (contents) => {
      const { binding, spawnProcess, summaryPath } = fixture()
      writeFileSync(summaryPath, contents)
      const adapter = new GrokAcpSessionAdapter({ spawnProcess })
      try {
        await expect(adapter.send(binding, 'blocked')).rejects.toThrow(
          'grok_model_binding_unverifiable'
        )
        expect(spawnProcess).not.toHaveBeenCalled()
      } finally {
        await adapter.close()
      }
    }
  )

  it('accepts the same persisted model in a fresh adapter', async () => {
    const { binding, spawnProcess } = fixture()
    const adapter = new GrokAcpSessionAdapter({ spawnProcess })
    try {
      await expect(adapter.sendWithReceipt(binding, 'same model')).resolves.toBeDefined()
      expect(spawnProcess).toHaveBeenCalledTimes(1)
    } finally {
      await adapter.close()
    }
  })
})
