type MainRendererSender = Readonly<{
  id: number
  isDestroyed: () => boolean
  getType: () => string
  getURL: () => string
}>

// Why: one fail-closed check for every privileged main-window IPC gate (browser, clipboard, UI),
// so a URL prefix such as file:// can never stand in for the pinned main-window id.
export function isTrustedMainRendererSender(
  sender: MainRendererSender,
  pinnedWebContentsId: number | null
): boolean {
  if (sender.isDestroyed() || sender.getType() !== 'window') {
    return false
  }
  if (pinnedWebContentsId != null) {
    return sender.id === pinnedWebContentsId
  }

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (!rendererUrl) {
    // Packaged builds trust only the registered main-window ID, never arbitrary file:// documents.
    return false
  }
  try {
    return new URL(sender.getURL()).origin === new URL(rendererUrl).origin
  } catch {
    return false
  }
}
