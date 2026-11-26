import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { gitExecFileAsyncMock } = vi.hoisted(() => ({ gitExecFileAsyncMock: vi.fn() }))
vi.mock('./runner', () => ({ gitExecFileAsync: gitExecFileAsyncMock }))

import { __resetMissingRemoteMemoForTests } from './missing-remote-memo'
import { readRemoteUrl } from './remote-url-probe'
import { isStableMissingGitRemoteError } from './stable-missing-git-remote-error'

let repoPath = ''
const missing = Object.assign(new Error('Command failed: git remote get-url upstream'), {
  stderr: "error: No such remote 'upstream'\n"
})

beforeEach(() => {
  __resetMissingRemoteMemoForTests()
  gitExecFileAsyncMock.mockReset()
  repoPath = mkdtempSync(join(tmpdir(), 'missing-remote-'))
  mkdirSync(join(repoPath, '.git'))
  writeFileSync(join(repoPath, '.git', 'config'), '[core]\n\tbare = false\n')
})
afterEach(() => rmSync(repoPath, { recursive: true, force: true }))

it('answers a missing remote from memory until the repo config changes', async () => {
  gitExecFileAsyncMock.mockRejectedValue(missing)
  await expect(readRemoteUrl({ repoPath }, 'upstream')).rejects.toThrow('upstream')
  const remembered = await readRemoteUrl({ repoPath }, 'upstream').catch((error: unknown) => error)
  expect(isStableMissingGitRemoteError(remembered)).toBe(true)
  expect(gitExecFileAsyncMock).toHaveBeenCalledTimes(1)

  writeFileSync(
    join(repoPath, '.git', 'config'),
    '[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@github.com:acme/repo.git\n'
  )
  gitExecFileAsyncMock.mockResolvedValue({ stdout: 'git@github.com:acme/repo.git\n' })
  await expect(readRemoteUrl({ repoPath }, 'upstream')).resolves.toContain('acme/repo')
  expect(gitExecFileAsyncMock).toHaveBeenCalledTimes(2)
})

it('never remembers a read that failed for another reason', async () => {
  gitExecFileAsyncMock.mockRejectedValue(new Error('fatal: unable to read config: timed out'))
  await expect(readRemoteUrl({ repoPath }, 'origin')).rejects.toThrow('timed out')
  await expect(readRemoteUrl({ repoPath }, 'origin')).rejects.toThrow('timed out')
  expect(gitExecFileAsyncMock).toHaveBeenCalledTimes(2)
})
