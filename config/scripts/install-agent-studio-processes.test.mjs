import { describe, expect, it } from 'vitest'
import {
  assertUserDataDirectoriesIdle,
  findActiveApplicationPaths,
  listRunningProcesses
} from './install-agent-studio-processes.mjs'

describe('process enumeration failures', () => {
  const psFails = () => {
    throw new Error('ps unavailable')
  }
  const path = '/Applications/Agent Studio.app'

  it.each([2, 3, null])('refuses pgrep failure status %s', (status) => {
    expect(() =>
      listRunningProcesses([path], {
        execFileSync: psFails,
        spawnSync: () => ({ status, stdout: '', stderr: '' })
      })
    ).toThrow('ps and pgrep failed')
  })

  it('accepts a clean no-match result, but not an error reported with it', () => {
    const commands = {
      execFileSync: psFails,
      spawnSync: () => ({ status: 1, stdout: '', stderr: '' })
    }
    expect(listRunningProcesses([path], commands)).toBe('')
    commands.spawnSync = () => ({ status: 1, stdout: '', stderr: 'permission denied' })
    expect(() => listRunningProcesses([path], commands)).toThrow('reported an error')
  })

  it('escapes application paths as literal pgrep patterns', () => {
    let received
    listRunningProcesses([path], {
      execFileSync: psFails,
      spawnSync: (_command, args) => {
        received = args
        return { status: 1, stdout: '', stderr: '' }
      }
    })
    expect(received).toEqual(['-lf', '/Applications/Agent Studio\\.app/'])
  })

  it.each([
    { status: 0, stdout: '123\n', stderr: '' },
    { status: 1, stdout: '', stderr: 'permission denied' },
    { status: 2, stdout: '', stderr: '' },
    { status: null, signal: 'SIGTERM', stdout: '', stderr: '' }
  ])('refuses a busy or unverifiable profile: %j', (result) => {
    expect(() => assertUserDataDirectoriesIdle(['/fixture/profile'], () => result)).toThrow()
  })

  it('checks file ownership instead of matching a data directory as an executable', () => {
    const calls = []
    assertUserDataDirectoriesIdle(['/fixture/profile'], (command, args) => {
      calls.push([command, args])
      return { status: 1, stdout: '', stderr: '' }
    })
    expect(calls).toEqual([['lsof', ['-t', '+D', '/fixture/profile']]])
  })
})

describe('findActiveApplicationProcesses', () => {
  it('ignores shell commands that only mention the app path later in their arguments', () => {
    const target = '/Applications/Agent Studio.app'
    const processes = [
      `101 /bin/zsh -lc pnpm install:mac:local && codesign '${target}'`,
      `102 ${target}/Contents/MacOS/Orca`,
      `103 ${target}/Contents/Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper --type=utility`,
      `104 /usr/bin/grep ${target}`,
      `105 ${target}.backup/Contents/MacOS/Orca`
    ].join('\n')

    expect(findActiveApplicationPaths(processes, [target])).toEqual([target])
  })

  it('does not confuse similarly prefixed backup bundles with the canonical app', () => {
    const target = '/Applications/Agent Studio.app'
    const processes = `105 ${target}.backup/Contents/MacOS/Orca`

    expect(findActiveApplicationPaths(processes, [target])).toEqual([])
  })
})
