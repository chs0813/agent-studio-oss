import { session, webContents, type Session } from 'electron'
import { browserManager } from '../browser/browser-manager'
import { browserSessionRegistry } from '../browser/browser-session-registry'
import { applyProxyToBrowserSession } from '../browser/browser-session-proxy'
import { awaitProxySessionApplication } from '../network/proxy-settings'
import { readN8nPublicationStatus } from '../workflow-n8n/n8n-publication-status'
import type { N8nPublicationStatus } from '../../shared/n8n-publication-status'

/** Same default profile as openN8nEditor; no credentials are extracted or moved between owners. */
export async function readN8nEditorPublication(
  baseUrl: string,
  workflowId: string
): Promise<N8nPublicationStatus> {
  const partition = browserSessionRegistry.resolveKnownPartition(null)
  if (!partition) {
    return { status: 'unverifiable', reason: 'unavailable' }
  }
  const editorSession = session.fromPartition(partition)
  return readN8nPublicationStatus(baseUrl, workflowId, async (url, init) => {
    await applyProxyToBrowserSession(editorSession)
    if (!(await awaitProxySessionApplication(editorSession))) {
      throw new Error('n8n_editor_proxy_unavailable')
    }
    const browserId = await readEditorBrowserId(editorSession, url)
    return editorSession.fetch(url, {
      ...init,
      ...(browserId ? { headers: { 'browser-id': browserId } } : {})
    })
  })
}

async function readEditorBrowserId(
  editorSession: Session,
  requestUrl: string
): Promise<string | null> {
  const origin = new URL(requestUrl).origin
  for (const guest of webContents.getAllWebContents()) {
    try {
      if (
        guest.isDestroyed() ||
        guest.session !== editorSession ||
        !browserManager.getManagedBrowserGuestContext(guest.id) ||
        new URL(guest.getURL()).origin !== origin
      ) {
        continue
      }
      // n8n binds its login cookie to this browser-owned identifier.
      const value: unknown = await guest.executeJavaScript("localStorage.getItem('n8n-browserId')")
      if (
        !guest.isDestroyed() &&
        new URL(guest.getURL()).origin === origin &&
        typeof value === 'string' &&
        /^[A-Za-z0-9_-]{1,200}$/.test(value)
      ) {
        return value
      }
    } catch {
      // The editor can close or navigate while its storage is being read.
    }
  }
  return null
}
