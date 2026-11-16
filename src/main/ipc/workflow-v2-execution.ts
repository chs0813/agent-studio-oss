import { ipcMain } from 'electron'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import type { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'

type Owner = Pick<
  StudioWorkflowRuns,
  'createTicket' | 'preview' | 'start' | 'getTicket' | 'subscribeTickets'
>
export function registerWorkflowV2ExecutionHandlers(owner: Owner | null): () => void {
  const subscriptions = new Map<number, () => void>()
  const ready = (event: Parameters<typeof requireTrustedBrowserRenderer>[0]) => {
    requireTrustedBrowserRenderer(event)
    if (!owner) {
      throw new Error('studio_workflow_execution_unavailable')
    }
    return owner
  }
  ipcMain.handle('workflow:v2CreateTicket', async (event, input: unknown) =>
    ready(event).createTicket(input)
  )
  ipcMain.handle('workflow:v2PreviewStart', async (event, input: unknown) =>
    ready(event).preview(input)
  )
  ipcMain.handle('workflow:v2Start', async (event, input: unknown) => ready(event).start(input))
  ipcMain.handle('workflow:v2GetTicket', async (event, input: unknown) =>
    ready(event).getTicket(input)
  )
  ipcMain.handle('workflow:v2SubscribeTickets', (event) => {
    requireTrustedBrowserRenderer(event)
    if (!owner) {
      throw new Error('studio_workflow_execution_unavailable')
    }
    const sender = event.sender
    subscriptions.get(sender.id)?.()
    const unsubscribe = owner.subscribeTickets(() => {
      if (sender.isDestroyed()) {
        stop()
      } else {
        sender.send('workflow:v2TicketChanged')
      }
    })
    const stop = () => {
      unsubscribe()
      sender.removeListener('destroyed', stop)
      if (subscriptions.get(sender.id) === stop) {
        subscriptions.delete(sender.id)
      }
    }
    subscriptions.set(sender.id, stop)
    sender.once('destroyed', stop)
  })
  ipcMain.handle('workflow:v2UnsubscribeTickets', (event) => {
    requireTrustedBrowserRenderer(event)
    subscriptions.get(event.sender.id)?.()
  })
  return () => {
    for (const stop of subscriptions.values()) {
      stop()
    }
  }
}
