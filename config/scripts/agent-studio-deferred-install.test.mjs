import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { claimDeferredInstall, waitForDeferredInstall } from './agent-studio-deferred-install.mjs'

const directories = []
afterEach(() => {
  for (const path of directories.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'studio deferred install '))
  directories.push(directory)
  const request = {
    root: '/fixture',
    sourceApp: '/fixture/Agent Studio.app',
    sourceHash: 'a'.repeat(64),
    requestId: 'request-1'
  }
  return { directory, request }
}

describe('deferred Agent Studio installation', () => {
  it('keeps one original request on repeated submission', () => {
    const { directory, request } = fixture()
    expect(claimDeferredInstall(directory, request).acquired).toBe(true)
    const repeated = claimDeferredInstall(directory, { ...request, requestId: 'request-2' })
    expect(repeated).toMatchObject({
      acquired: false,
      job: { requestId: 'request-1', status: 'waiting' }
    })
  })

  it('admits only one of two real concurrent submitters', async () => {
    const { directory, request } = fixture()
    const program = `
      import { claimDeferredInstall } from ${JSON.stringify(new URL('./agent-studio-deferred-install.mjs', import.meta.url).href)};
      const result = claimDeferredInstall(process.argv[1], JSON.parse(process.argv[2]));
      process.stdout.write(JSON.stringify(result) + '\\n');
      process.stdin.resume();
    `
    const children = [1, 2].map(() =>
      spawn(process.execPath, [
        '--input-type=module',
        '-e',
        program,
        directory,
        JSON.stringify(request)
      ])
    )
    try {
      const results = await Promise.all(
        children.map(
          (child) =>
            new Promise((accept, reject) => {
              let output = ''
              child.on('error', reject)
              child.on('exit', (code) => reject(new Error(`submit fixture exited: ${code}`)))
              child.stdout.on('data', (chunk) => {
                output += chunk.toString()
                if (output.includes('\n')) {
                  accept(JSON.parse(output.trim()))
                }
              })
            })
        )
      )
      expect(results.filter((result) => result.acquired)).toHaveLength(1)
      expect(results.map((result) => result.job.pid)).toEqual([
        results[0].job.pid,
        results[0].job.pid
      ])
    } finally {
      await Promise.all(
        children.map((child) =>
          child.exitCode !== null || child.signalCode !== null
            ? Promise.resolve()
            : new Promise((accept) => {
                child.once('exit', accept)
                child.stdin.end()
              })
        )
      )
    }
  })

  it('does not replace an active request with a different artifact', () => {
    const { directory, request } = fixture()
    claimDeferredInstall(directory, request)
    const before = readFileSync(join(directory, 'pending.json'), 'utf8')
    expect(() =>
      claimDeferredInstall(directory, { ...request, sourceHash: 'b'.repeat(64) })
    ).toThrow('另一构建')
    expect(readFileSync(join(directory, 'pending.json'), 'utf8')).toBe(before)
  })

  it('retains a stopped worker receipt instead of guessing whether installation completed', () => {
    const { directory, request } = fixture()
    claimDeferredInstall(directory, request)
    const before = readFileSync(join(directory, 'pending.json'), 'utf8')
    expect(() => claimDeferredInstall(directory, request, () => false)).toThrow('结果无法确认')
    expect(readFileSync(join(directory, 'pending.json'), 'utf8')).toBe(before)
  })

  it('waits for the original application owner and installs once without stopping it', async () => {
    const ready = vi
      .fn()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValue(true)
    const verify = vi.fn()
    const install = vi.fn()
    const wait = vi.fn().mockResolvedValue(undefined)
    await waitForDeferredInstall({ ready, verify, install, wait })
    expect(wait).toHaveBeenCalledTimes(2)
    expect(verify).toHaveBeenCalledTimes(1)
    expect(install).toHaveBeenCalledTimes(1)
    expect(ready.mock.invocationCallOrder[2]).toBeLessThan(verify.mock.invocationCallOrder[0])
    expect(verify.mock.invocationCallOrder[0]).toBeLessThan(install.mock.invocationCallOrder[0])
  })

  it('refuses installation when process or user-data activity cannot be verified', async () => {
    const install = vi.fn()
    await expect(
      waitForDeferredInstall({
        ready: () => {
          throw new Error('activity unverifiable')
        },
        verify: vi.fn(),
        install,
        wait: vi.fn()
      })
    ).rejects.toThrow('activity unverifiable')
    expect(install).not.toHaveBeenCalled()
  })

  it('rechecks the submitted artifact after waiting instead of silently selecting a new package', async () => {
    const install = vi.fn()
    await expect(
      waitForDeferredInstall({
        ready: () => true,
        verify: () => {
          throw new Error('submitted artifact changed')
        },
        install,
        wait: vi.fn()
      })
    ).rejects.toThrow('submitted artifact changed')
    expect(install).not.toHaveBeenCalled()
  })

  it('keeps an installation failure visible and does not automatically repeat the copy', async () => {
    const install = vi.fn(() => {
      throw new Error('installation failed')
    })
    await expect(
      waitForDeferredInstall({ ready: () => true, verify: vi.fn(), install, wait: vi.fn() })
    ).rejects.toThrow('installation failed')
    expect(install).toHaveBeenCalledTimes(1)
  })
})
