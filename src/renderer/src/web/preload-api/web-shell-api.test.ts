// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { createShellApi } from './web-shell-api'

it('reports the missing native Obsidian host without opening a browser tab', async () => {
  const open = vi.spyOn(window, 'open')
  try {
    await expect(
      createShellApi().openObsidianUrl('obsidian://open?vault=Knowledge&file=note.md')
    ).rejects.toThrow('native_obsidian_host_unsupported')
    expect(open).not.toHaveBeenCalled()
  } finally {
    open.mockRestore()
  }
})
