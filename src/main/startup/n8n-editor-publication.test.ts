import { beforeEach, expect, it, vi } from 'vitest'
import { readN8nEditorPublication } from './n8n-editor-publication'

const state = vi.hoisted(() => ({
  partition: vi.fn<() => string | null>(),
  fetch: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  applyProxy: vi.fn<() => Promise<void>>(),
  proxyReady: vi.fn<() => Promise<boolean>>(),
  session: vi.fn(),
  contents: vi.fn(),
  guestContext: vi.fn()
}))
vi.mock('electron', () => ({
  session: { fromPartition: state.session },
  webContents: { getAllWebContents: state.contents }
}))
vi.mock('../browser/browser-manager', () => ({
  browserManager: { getManagedBrowserGuestContext: state.guestContext }
}))
vi.mock('../browser/browser-session-registry', () => ({
  browserSessionRegistry: { resolveKnownPartition: state.partition }
}))
vi.mock('../browser/browser-session-proxy', () => ({
  applyProxyToBrowserSession: state.applyProxy
}))
vi.mock('../network/proxy-settings', () => ({
  awaitProxySessionApplication: state.proxyReady
}))
beforeEach(() => {
  vi.clearAllMocks()
  state.partition.mockReturnValue('persist:existing-default-profile')
  state.session.mockReturnValue({ fetch: state.fetch })
  state.applyProxy.mockResolvedValue(undefined)
  state.proxyReady.mockResolvedValue(true)
  state.contents.mockReturnValue([])
  state.guestContext.mockReturnValue({ owner: 'desktop-webview' })
})
it('uses exactly the existing default editor profile with its original fetch and no exported credentials', async () => {
  const version = '11111111-1111-4111-8111-111111111111'
  state.fetch.mockResolvedValue(
    Response.json({
      data: {
        status: 'published',
        liveVersionId: version,
        pendingVersionId: null
      }
    })
  )
  expect(await readN8nEditorPublication('https://engine.example', 'flow')).toMatchObject({
    status: 'published',
    liveVersionId: version
  })
  expect(state.partition).toHaveBeenCalledExactlyOnceWith(null)
  expect(state.session).toHaveBeenCalledExactlyOnceWith('persist:existing-default-profile')
  expect(state.fetch).toHaveBeenCalledExactlyOnceWith(
    'https://engine.example/rest/workflows/flow/publication-status',
    expect.objectContaining({ credentials: 'include', redirect: 'error' })
  )
  expect(state.fetch.mock.calls[0]?.[1]?.headers).toBeUndefined()
  expect(state.applyProxy).toHaveBeenCalledExactlyOnceWith({ fetch: state.fetch })
  expect(state.proxyReady).toHaveBeenCalledExactlyOnceWith({ fetch: state.fetch })
})
it('does not construct another profile when the original owner cannot resolve its partition', async () => {
  state.partition.mockReturnValue(null)
  expect(await readN8nEditorPublication('https://engine.example', 'flow')).toEqual({
    status: 'unverifiable',
    reason: 'unavailable'
  })
  expect(state.session).not.toHaveBeenCalled()
})
it('retains the browser binding used by the original n8n editor login', async () => {
  const editorSession = { fetch: state.fetch }
  state.session.mockReturnValue(editorSession)
  const guest = {
    id: 91,
    session: editorSession,
    isDestroyed: () => false,
    getURL: () => 'https://engine.example/workflow/flow',
    executeJavaScript: vi.fn().mockResolvedValue('original-editor-browser-id')
  }
  state.contents.mockReturnValue([guest])
  state.fetch.mockResolvedValue(
    Response.json({
      data: { status: 'not_published', liveVersionId: null, pendingVersionId: null }
    })
  )
  await readN8nEditorPublication('https://engine.example', 'flow')
  expect(state.fetch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ headers: { 'browser-id': 'original-editor-browser-id' } })
  )
})

it.each(['profile', 'origin', 'unmanaged', 'navigation', 'invalid-id'])(
  'does not use browser metadata from a different or invalid %s context',
  async (failure) => {
    const editorSession = { fetch: state.fetch }
    state.session.mockReturnValue(editorSession)
    const getURL = vi.fn().mockReturnValue('https://engine.example/workflow/flow')
    if (failure === 'origin') {
      getURL.mockReturnValue('https://other.example/workflow/flow')
    }
    if (failure === 'navigation') {
      getURL
        .mockReturnValueOnce('https://engine.example/workflow/flow')
        .mockReturnValue('https://other.example')
    }
    if (failure === 'unmanaged') {
      state.guestContext.mockReturnValue(null)
    }
    const guest = {
      id: 91,
      session: failure === 'profile' ? {} : editorSession,
      isDestroyed: () => false,
      getURL,
      executeJavaScript: vi
        .fn()
        .mockResolvedValue(
          failure === 'invalid-id' ? 'invalid\r\nheader' : 'original-editor-browser-id'
        )
    }
    state.contents.mockReturnValue([guest])
    state.fetch.mockResolvedValue(
      Response.json({
        data: { status: 'not_published', liveVersionId: null, pendingVersionId: null }
      })
    )
    await readN8nEditorPublication('https://engine.example', 'flow')
    expect(state.fetch.mock.calls[0]?.[1]?.headers).toBeUndefined()
    if (['profile', 'origin', 'unmanaged'].includes(failure)) {
      expect(guest.executeJavaScript).not.toHaveBeenCalled()
    }
  }
)
it('holds the publication request until the latest proxy transition is ready', async () => {
  let release: ((ready: boolean) => void) | undefined
  state.proxyReady.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  state.fetch.mockResolvedValue(Response.json({ data: { status: 'draft_only' } }))
  const pending = readN8nEditorPublication('https://engine.example', 'flow')
  await vi.waitFor(() => expect(state.proxyReady).toHaveBeenCalledOnce())
  expect(state.fetch).not.toHaveBeenCalled()
  release?.(true)
  await pending
  expect(state.fetch).toHaveBeenCalledOnce()
})
it.each(['apply', 'readiness'])('does not fetch when proxy %s fails', async (failure) => {
  if (failure === 'apply') {
    state.applyProxy.mockRejectedValueOnce(new Error('proxy configuration failed'))
  } else {
    state.proxyReady.mockResolvedValueOnce(false)
  }
  expect(await readN8nEditorPublication('https://engine.example', 'flow')).toEqual({
    status: 'unverifiable',
    reason: 'unavailable'
  })
  expect(state.fetch).not.toHaveBeenCalled()
})
