import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), removeHandler: vi.fn() } }))

const { recreateMissingTerminalWorkingDirectory } =
  await import('./terminal-working-directory-recreation')

describe('recreateMissingTerminalWorkingDirectory', () => {
  let root: string | null = null
  afterEach(() => {
    if (root) {
      rmSync(root, { recursive: true, force: true })
      root = null
    }
  })

  it('recreates an absent directory inside an allowed root', async () => {
    root = mkdtempSync(join(tmpdir(), 'cwd-recreate-'))
    const target = join(root, 'agent', 'project')
    await expect(recreateMissingTerminalWorkingDirectory(target, [root])).resolves.toEqual({
      created: true
    })
    expect(statSync(target).isDirectory()).toBe(true)
  })

  it('leaves an existing path untouched', async () => {
    root = mkdtempSync(join(tmpdir(), 'cwd-recreate-'))
    const file = join(root, 'already-here')
    writeFileSync(file, 'x')
    await expect(recreateMissingTerminalWorkingDirectory(file, [root])).resolves.toEqual({
      created: false
    })
    expect(statSync(file).isFile()).toBe(true)
  })

  it('refuses paths outside the allowed roots or with traversal', async () => {
    root = mkdtempSync(join(tmpdir(), 'cwd-recreate-'))
    await expect(recreateMissingTerminalWorkingDirectory('/etc/agent', [root])).rejects.toThrow()
    await expect(
      recreateMissingTerminalWorkingDirectory(`${root}/../escape`, [root])
    ).rejects.toThrow()
    await expect(recreateMissingTerminalWorkingDirectory('relative/dir', [root])).rejects.toThrow()
    await expect(recreateMissingTerminalWorkingDirectory(root, [root])).rejects.toThrow()
  })
})
