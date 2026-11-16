import { describe, expect, it, vi } from 'vitest'

const runProcess = vi.fn(async (_spec: { args: string[] }) => ({ code: 0, stdout: '', stderr: '' }))
vi.mock('../../shared/child-process/run-process', () => ({ runProcess }))

const { readClaudeContextCommand } = await import('./claude-context-command')

describe('Claude context measurement', () => {
  it('reads /context without appending a turn to the session record', async () => {
    await readClaudeContextCommand({ agent: 'claude', sessionId: 'session-1', cwd: '/tmp/ws' })
    expect(runProcess).toHaveBeenCalledOnce()
    expect(runProcess.mock.calls[0]?.[0]).toMatchObject({
      args: expect.arrayContaining([
        '--resume',
        'session-1',
        '/context',
        '--no-session-persistence'
      ])
    })
  })
})
