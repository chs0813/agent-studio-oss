type CloseDisposal = () => void
type MainWindowCloseTarget = {
  on: (event: 'closed', listener: CloseDisposal) => unknown
  once: (event: 'closed', listener: CloseDisposal) => unknown
  removeListener: (event: 'closed', listener: CloseDisposal) => unknown
}

type CloseDisposalBucket = {
  disposals: Map<symbol, CloseDisposal>
  onClosed: CloseDisposal
}

const closeDisposalsByWindow = new WeakMap<MainWindowCloseTarget, CloseDisposalBucket>()

/** Shares one BrowserWindow listener while preserving independent service cleanup ownership. */
export function registerMainWindowCloseDisposal(
  window: MainWindowCloseTarget,
  dispose: CloseDisposal
): CloseDisposal {
  let bucket = closeDisposalsByWindow.get(window)
  if (!bucket) {
    const disposals = new Map<symbol, CloseDisposal>()
    const onClosed = (): void => {
      window.removeListener?.('closed', onClosed)
      closeDisposalsByWindow.delete(window)
      const pending = [...disposals.values()]
      disposals.clear()
      for (const closeDisposal of pending) {
        closeDisposal()
      }
    }
    bucket = { disposals, onClosed }
    closeDisposalsByWindow.set(window, bucket)
    // Why: production BrowserWindow supports on/removeListener; lean integration
    // stubs may expose only once, which still preserves the one-shot lifecycle.
    if (typeof window.on === 'function') {
      window.on('closed', onClosed)
    } else {
      window.once('closed', onClosed)
    }
  }
  const token = Symbol('main-window-close-disposal')
  bucket.disposals.set(token, dispose)
  return () => {
    const current = closeDisposalsByWindow.get(window)
    if (!current || !current.disposals.delete(token) || current.disposals.size > 0) {
      return
    }
    window.removeListener?.('closed', current.onClosed)
    closeDisposalsByWindow.delete(window)
  }
}
