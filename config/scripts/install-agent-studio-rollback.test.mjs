import { describe, expect, it, vi } from 'vitest'
import {
  isDuplicateAgentStudioApplicationName,
  moveAppBundleToDisabledTrash,
  replaceAppBundle,
  resolveDisabledRollbackPath
} from './install-agent-studio-rollback.mjs'

describe('Agent Studio local-install rollback bundle', () => {
  it('selects only real duplicate app bundles', () => {
    expect(isDuplicateAgentStudioApplicationName('Agent Studio 2.app')).toBe(true)
    expect(isDuplicateAgentStudioApplicationName('Orca.app')).toBe(true)
    expect(isDuplicateAgentStudioApplicationName('Orca Computer Use.app')).toBe(true)
    expect(isDuplicateAgentStudioApplicationName('Agent Studio Computer Use.app')).toBe(true)
    expect(isDuplicateAgentStudioApplicationName('Agent Studio.app')).toBe(false)
    expect(isDuplicateAgentStudioApplicationName('Agent Studio.app.backup')).toBe(false)
    expect(isDuplicateAgentStudioApplicationName('Agent Studio.app 2')).toBe(false)
  })

  it('uses a non-app suffix and avoids an existing rollback path', () => {
    const applicationPath = '/Applications/Agent Studio.app'
    const first = '/Applications/Agent Studio.rollback-42.app.disabled'

    expect(resolveDisabledRollbackPath(applicationPath, 42, (path) => path === first)).toBe(
      `${first}-1`
    )
  })

  it('renames before trashing so LaunchServices cannot scan a bare app bundle', () => {
    const calls = []
    const disabledPath = moveAppBundleToDisabledTrash('/Applications/Agent Studio.app', {
      nowMs: 42,
      exists: () => false,
      rename: (from, to) => calls.push(['rename', from, to]),
      trash: (path) => calls.push(['trash', path])
    })

    expect(disabledPath).toBe('/Applications/Agent Studio.rollback-42.app.disabled')
    expect(calls).toEqual([
      [
        'rename',
        '/Applications/Agent Studio.app',
        '/Applications/Agent Studio.rollback-42.app.disabled'
      ],
      ['trash', '/Applications/Agent Studio.rollback-42.app.disabled']
    ])
  })

  it('restores the canonical path when Trash fails', () => {
    const rename = vi.fn()
    const failure = new Error('trash failed')

    expect(() =>
      moveAppBundleToDisabledTrash('/Applications/Agent Studio.app', {
        nowMs: 42,
        exists: () => false,
        rename,
        trash: () => {
          throw failure
        }
      })
    ).toThrow(failure)
    expect(rename).toHaveBeenNthCalledWith(
      1,
      '/Applications/Agent Studio.app',
      '/Applications/Agent Studio.rollback-42.app.disabled'
    )
    expect(rename).toHaveBeenNthCalledWith(
      2,
      '/Applications/Agent Studio.rollback-42.app.disabled',
      '/Applications/Agent Studio.app'
    )
  })

  it('rejects a non-app source', () => {
    expect(() =>
      resolveDisabledRollbackPath('/Applications/Agent Studio', 42, () => false)
    ).toThrow('回滚源不是 macOS App bundle')
  })
})

it('restores the previous canonical bundle if the staged replacement rename fails', () => {
  const paths = new Set(['/Applications/Agent Studio.app', '/Applications/staging.app'])
  const trash = vi.fn()
  const rename = vi.fn((from, to) => {
    if (from.endsWith('staging.app')) {
      throw new Error('replacement failed')
    }
    if (!paths.delete(from)) {
      throw new Error('source missing')
    }
    paths.add(to)
  })
  expect(() =>
    replaceAppBundle('/Applications/Agent Studio.app', '/Applications/staging.app', {
      nowMs: 42,
      exists: (path) => paths.has(path),
      rename,
      trash
    })
  ).toThrow('replacement failed')
  expect(paths.has('/Applications/Agent Studio.app')).toBe(true)
  expect(trash).not.toHaveBeenCalled()
})
it('disables the previous bundle until a successful cutover and then trashes it', () => {
  const paths = new Set(['/Applications/Agent Studio.app', '/Applications/staging.app'])
  const calls = []
  replaceAppBundle('/Applications/Agent Studio.app', '/Applications/staging.app', {
    nowMs: 42,
    exists: (path) => paths.has(path),
    rename: (from, to) => {
      paths.delete(from)
      paths.add(to)
      calls.push(['rename', from, to])
    },
    trash: (path) => {
      calls.push(['trash', path])
      paths.delete(path)
    }
  })
  expect(calls.at(-1)?.[0]).toBe('trash')
  expect(paths.has('/Applications/Agent Studio.app')).toBe(true)
})
