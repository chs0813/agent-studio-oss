import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { localPathsEqual } from './local-path-identity'
import { checkWorkBuddySessionBinding } from './native-session/workbuddy-session-binding'
import type { NativeSessionBinding } from '../shared/native-session-adapter-types'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function fixture(base = tmpdir()) {
  const root = mkdtempSync(join(base, 'studio-path-identity-'))
  directories.push(root)
  const directory = join(root, 'workspace')
  const alias = join(root, 'alias')
  mkdirSync(directory)
  symlinkSync(directory, alias, process.platform === 'win32' ? 'junction' : 'dir')
  return { root, directory, alias }
}

it('compares local directory aliases without merging distinct or missing directories', () => {
  const { root, directory, alias } = fixture()
  expect(localPathsEqual(directory, alias)).toBe(true)
  expect(localPathsEqual(directory, `${alias}/`)).toBe(true)
  expect(localPathsEqual(directory, root)).toBe(false)
  expect(localPathsEqual(directory, join(root, 'missing'))).toBe(false)
  expect(localPathsEqual(null, undefined)).toBe(false)
})

it.runIf(process.platform === 'darwin')('unifies the system /tmp and /private/tmp aliases', () => {
  const { directory } = fixture('/tmp')
  expect(localPathsEqual(directory, realpathSync(directory))).toBe(true)
})

it('keeps a WorkBuddy binding across directory aliases and rejects another workspace', () => {
  const { root, directory, alias } = fixture()
  const binding: NativeSessionBinding = {
    agent: 'workbuddy',
    sessionId: 'stable-session',
    managedAgentId: 'stable-agent',
    cwd: directory
  }
  expect(() => checkWorkBuddySessionBinding({ ...binding, cwd: alias }, { binding })).not.toThrow()
  expect(() => checkWorkBuddySessionBinding({ ...binding, cwd: root }, { binding })).toThrow(
    'native_session_binding_conflict'
  )
})
