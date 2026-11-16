import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeSessionDirectories, resolveAddDirArgument } from './claude-session-directories'

describe('resolveAddDirArgument', () => {
  const root = mkdtempSync(join(tmpdir(), 'add-dir-'))
  mkdirSync(join(root, 'sub dir'))
  writeFileSync(join(root, 'file.txt'), '')

  it('accepts absolute, quoted and cwd-relative folders', () => {
    expect(resolveAddDirArgument(join(root, 'sub dir'), undefined)).toBe(join(root, 'sub dir'))
    expect(resolveAddDirArgument(`"${join(root, 'sub dir')}"`, undefined)).toBe(
      join(root, 'sub dir')
    )
    expect(resolveAddDirArgument('sub dir', root)).toBe(join(root, 'sub dir'))
  })

  it('refuses an empty argument, a file and a missing path', () => {
    expect(() => resolveAddDirArgument('  ', root)).toThrow('native_add_dir_path_required')
    expect(() => resolveAddDirArgument('file.txt', root)).toThrow('native_add_dir_not_directory')
    expect(() => resolveAddDirArgument('nope', root)).toThrow('native_add_dir_not_directory')
  })
})

describe('ClaudeSessionDirectories', () => {
  it('passes each added folder once as --add-dir and survives a restart', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'add-dir-store-')), 'dirs.json')
    const first = new ClaudeSessionDirectories()
    first.persistTo(() => file)
    first.add('s1', '/a')
    first.add('s1', '/b')
    first.add('s1', '/a')
    const restarted = new ClaudeSessionDirectories()
    restarted.persistTo(() => file)
    expect(restarted.args('s1')).toEqual(['--add-dir', '/a', '--add-dir', '/b'])
    expect(restarted.args('s2')).toEqual([])
  })
})
