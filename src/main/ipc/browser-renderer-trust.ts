import { isTrustedMainRendererSender } from './main-renderer-sender-trust'

let trustedBrowserRendererWebContentsId: number | null = null

type BrowserRendererSender = Readonly<{
  id: number
  isDestroyed: () => boolean
  getType: () => string
  getURL: () => string
  mainFrame: object
}>

export function setTrustedBrowserRendererWebContentsId(webContentsId: number | null): void {
  trustedBrowserRendererWebContentsId = webContentsId
}

type BrowserRendererEvent = Readonly<{ sender: BrowserRendererSender; senderFrame: object | null }>

export function requireTrustedBrowserRenderer(event: BrowserRendererEvent): void {
  if (event.senderFrame !== event.sender.mainFrame || !isTrustedBrowserRenderer(event.sender)) {
    throw new Error('ipc_untrusted_renderer')
  }
}

export function isTrustedBrowserRenderer(sender: BrowserRendererSender): boolean {
  return isTrustedMainRendererSender(sender, trustedBrowserRendererWebContentsId)
}
