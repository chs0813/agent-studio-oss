import { expect, it, vi } from 'vitest'
import { studioSshFilesystem } from './studio-ssh-filesystem'
const { requireProvider } = vi.hoisted(() => ({ requireProvider: vi.fn() }))
vi.mock('../providers/ssh-filesystem-dispatch', () => ({
  requireSshFilesystemProvider: requireProvider
}))

it('uses the execution host provider, preserves symlink identity, and re-resolves reconnects', async () => {
  const first = { lstat: vi.fn(async () => ({ type: 'symlink' })), createDirNoClobber: vi.fn() }
  const second = { lstat: vi.fn(async () => ({ type: 'directory' })), createDirNoClobber: vi.fn() }
  requireProvider.mockReturnValue(first)
  const filesystem = studioSshFilesystem('server')
  expect(await filesystem.inspect('/remote/Studio')).toBe('other')
  requireProvider.mockReturnValue(second)
  expect(await filesystem.inspect('/remote/Studio')).toBe('directory')
  await filesystem.mkdir('/remote/Studio/new')
  expect(second.createDirNoClobber).toHaveBeenCalledWith('/remote/Studio/new')
  expect(first.createDirNoClobber).not.toHaveBeenCalled()
  expect(requireProvider).toHaveBeenLastCalledWith('server')
})

it('does not treat provider disconnect as a missing directory or fall back to local creation', async () => {
  const missing = Object.assign(new Error('missing'), { code: 'ENOENT' })
  const lstat = vi
    .fn()
    .mockRejectedValueOnce(missing)
    .mockRejectedValueOnce(new Error('connection dropped'))
  requireProvider.mockReturnValue({ lstat })
  const filesystem = studioSshFilesystem('server')
  expect(await filesystem.inspect('/missing')).toBe('missing')
  await expect(filesystem.inspect('/remote/Studio')).rejects.toThrow('connection dropped')
  requireProvider.mockReturnValue({ stat: vi.fn() })
  await expect(filesystem.inspect('/remote/Studio')).rejects.toThrow(
    'studio_remote_lstat_unavailable'
  )
})
