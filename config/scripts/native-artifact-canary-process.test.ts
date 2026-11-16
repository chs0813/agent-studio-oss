import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { scopedCanarySpawn } from './native-artifact-canary-process'
import { withCanaryDeadline } from './native-artifact-canary-lifecycle'

describe('scoped artifact canary child ownership', () => {
  it('does not spawn after the scope has closed', async () => {
    const spawn = vi.fn()
    let attempt: (() => void) | undefined
    await withCanaryDeadline(1000, async (scope) => {
      const ownedSpawn = scopedCanarySpawn(scope, tmpdir(), join(tmpdir(), 'unused-home'), spawn)
      attempt = () => {
        ownedSpawn('unused', [], {})
      }
    })
    expect(() => attempt?.()).toThrow('canary_execution_closed')
    expect(spawn).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform === 'win32')(
    'verifies exit of its detached real child without a provider',
    async () => {
      let pid: number | undefined
      const originalHome = process.env.CODEX_HOME
      await withCanaryDeadline(5000, async (scope) => {
        const spawn = scopedCanarySpawn(scope, tmpdir(), join(tmpdir(), 'unused-home'))
        const child = spawn(
          process.execPath,
          [
            '-e',
            'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("ready")'
          ],
          {
            stdio: ['pipe', 'pipe', 'pipe']
          }
        )
        pid = child.pid
        await once(child.stdout, 'data')
        expect(pid).toBeGreaterThan(0)
      })
      expect(process.env.CODEX_HOME).toBe(originalHome)
      expect(() => process.kill(pid!, 0)).toThrow()
    }
  )

  it.skipIf(process.platform === 'win32')(
    'refuses success when termination proof is unavailable',
    async () => {
      const { forceTerminateProcessTree } =
        await import('../../src/shared/child-process/process-tree-termination')
      const terminate = vi.fn(async (child) => {
        await forceTerminateProcessTree(child)
        return false
      })
      await expect(
        withCanaryDeadline(5000, async (scope) => {
          const spawn = scopedCanarySpawn(
            scope,
            tmpdir(),
            join(tmpdir(), 'unused-home'),
            undefined,
            terminate
          )
          const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
            stdio: ['pipe', 'pipe', 'pipe']
          })
          await once(child, 'spawn')
          return 'receipt'
        })
      ).rejects.toThrow('canary_cleanup_unconfirmed')
      expect(terminate).toHaveBeenCalledOnce()
    }
  )
})
