import { beforeEach, expect, it, vi } from 'vitest'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'

const mocks = vi.hoisted(() => ({ handle: vi.fn(), openExternal: vi.fn() }))
vi.mock('electron', () => ({
  ipcMain: { handle: mocks.handle },
  shell: { openExternal: mocks.openExternal }
}))
import { parseObsidianSourceUrl, registerObsidianSourceHandler } from './shell-obsidian'

beforeEach(() => {
  vi.clearAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
})
const source = 'obsidian://open?vault=Agent-Operations&file=30-Knowledge%2FMethods%2Fverified.md'

it('accepts canonical Evolve vault and relative file source links', () => {
  expect(parseObsidianSourceUrl(source)).toBe(source)
  expect(parseObsidianSourceUrl('obsidian://open?vault=知识库&file=资料%2F审核.md')).toContain(
    'obsidian://open?'
  )
})
it.each([
  'https://example.com',
  'file:///etc/passwd',
  'javascript:alert(1)',
  'obsidian://new?vault=KB&file=a.md',
  'obsidian://advanced-uri?vault=KB&file=a.md',
  'obsidian://open?vault=KB&file=a.md&overwrite=true',
  'obsidian://open?vault=KB&file=a.md&file=b.md',
  'obsidian://open?vault=KB&file=%2e%2e%2fsecret.md',
  'obsidian://open?vault=KB&file=%2Fetc%2Fpasswd',
  'obsidian://open?vault=KB&file=C%3A%5Csecret.md',
  'obsidian://open?vault=KB&file=a%00.md',
  'obsidian://secret@open?vault=KB&file=a.md',
  'obsidian://open?vault=KB&file=a.md#command',
  'obsidian://open?vault=KB',
  ''
])('rejects URLs outside the source-opening contract: %s', (url) => {
  expect(() => parseObsidianSourceUrl(url)).toThrow()
})
it('opens sources only from the original trusted main renderer', async () => {
  registerObsidianSourceHandler()
  const frame = {}
  const sender = {
    id: 7,
    mainFrame: frame,
    isDestroyed: () => false,
    getType: () => 'window',
    getURL: () => 'file:///studio/index.html'
  }
  const handler = mocks.handle.mock.calls[0][1]
  expect(() => handler({ sender, senderFrame: {} }, source)).toThrow('ipc_untrusted_renderer')
  expect(mocks.openExternal).not.toHaveBeenCalled()
  await handler({ sender, senderFrame: frame }, source)
  expect(mocks.openExternal).toHaveBeenCalledOnce()
  expect(mocks.openExternal).toHaveBeenCalledWith(source)
})
