import { ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { NativeSessionSpawn } from './native-session-process'
import { NativeCliSessionAdapter } from './native-cli-session'

function childProcess() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const stdio: ChildProcessWithoutNullStreams['stdio'] = [stdin, stdout, stderr, null, null]
  return Object.assign(new ChildProcess(), {
    stdin,
    stdout,
    stderr,
    stdio,
    kill: vi.fn(() => true)
  })
}

it('selects per-Agent additions before the native launch and keeps other Agents unchanged', async () => {
  const root = mkdtempSync(join(tmpdir(), 'claude-mcp-'))
  const children = [childProcess(), childProcess()]
  let index = 0
  const spawn = vi.fn<NativeSessionSpawn>(() => {
    const child = children[index++]
    if (!child) {
      throw new Error('unexpected_spawn')
    }
    return child
  })
  const resolveMcpServers = vi.fn(async (binding: { managedAgentId?: string | null }) =>
    binding.managedAgentId === 'a'
      ? [
          {
            name: 'notes',
            server: { transport: 'stdio' as const, command: 'fixture-mcp', args: [] }
          }
        ]
      : []
  )
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'fixture-claude',
    spawnProcess: spawn,
    resolveMcpServers,
    permissionModesFile: () => join(root, 'modes.json'),
    pendingCreatesDirectory: () => join(root, 'pending')
  })
  try {
    await adapter.send(
      { agent: 'claude', managedAgentId: 'a', sessionId: 'session-a', cwd: root },
      'first'
    )
    const first = spawn.mock.calls[0]?.[1] ?? []
    const config = first[first.indexOf('--mcp-config') + 1]
    expect(JSON.parse(config ?? '{}')).toMatchObject({
      mcpServers: { notes: { command: 'fixture-mcp' } }
    })
    children[0]?.emit('exit', 0)
    await adapter.send(
      { agent: 'claude', managedAgentId: 'b', sessionId: 'session-b', cwd: root },
      'second'
    )
    expect(spawn.mock.calls[1]?.[1]).not.toContain('--mcp-config')
    expect(resolveMcpServers).toHaveBeenCalledTimes(2)
  } finally {
    for (const child of children) {
      child.emit('exit', 0)
    }
    await adapter.close()
  }
})

it('does not spawn or mark a prompt submitted when an original source reference is stale', async () => {
  const spawn = vi.fn<NativeSessionSpawn>()
  const beforeSend = vi.fn()
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'fixture-claude',
    spawnProcess: spawn,
    resolveMcpServers: async () => {
      throw new Error('studio_mcp_source_changed')
    }
  })
  try {
    await expect(
      adapter.send({ agent: 'claude', sessionId: 'original' }, 'text', { beforeSend })
    ).rejects.toThrow('studio_mcp_source_changed')
    expect(spawn).not.toHaveBeenCalled()
    expect(beforeSend).not.toHaveBeenCalled()
  } finally {
    await adapter.close()
  }
})
