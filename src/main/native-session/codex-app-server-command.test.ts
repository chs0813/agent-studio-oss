import { afterEach, describe, expect, it, vi } from 'vitest'

const probes = vi.hoisted(() => ({
  runProcess: vi.fn(),
  resolveCodexCommand: vi.fn(() => '/test/path/codex'),
  existsSync: vi.fn(() => true)
}))

vi.mock('../../shared/child-process/run-process', () => ({ runProcess: probes.runProcess }))
vi.mock('../../shared/node-cli-command-resolution', () => ({
  resolveCodexCommand: probes.resolveCodexCommand
}))
vi.mock('node:fs', () => ({ existsSync: probes.existsSync }))

import { resolveCodexAppServerCommand } from './codex-app-server-command'

describe('Codex app-server command', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    probes.runProcess.mockReset()
    probes.existsSync.mockReturnValue(true)
  })

  it('keeps a working resolved CLI', async () => {
    probes.runProcess.mockResolvedValue({ code: 0, stdout: 'codex-cli 0.155.0\n' })

    await expect(resolveCodexAppServerCommand()).resolves.toBe('/test/path/codex')
    expect(probes.runProcess).toHaveBeenCalledTimes(1)
  })

  it('skips a broken executable shim and uses the macOS app CLI', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    probes.runProcess
      .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'Missing optional dependency' })
      .mockResolvedValueOnce({ code: 0, stdout: 'codex-cli 0.155.0-alpha.16\n' })

    await expect(resolveCodexAppServerCommand()).resolves.toBe(
      '/Applications/ChatGPT.app/Contents/Resources/codex'
    )
    expect(probes.runProcess).toHaveBeenCalledTimes(2)
  })

  it('fails closed when no candidate starts', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    probes.runProcess.mockRejectedValue(new Error('ENOENT'))

    await expect(resolveCodexAppServerCommand()).rejects.toThrow('codex_native_cli_unavailable')
  })
})
