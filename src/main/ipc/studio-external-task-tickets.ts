import { StudioExternalTaskReadSchema } from '../../shared/studio-external-task-ticket'
import type { AutomationService } from '../automations/service'
import { deliverExternalTaskSourceEvent } from '../studio-external-task-tickets/external-task-source-events'
import { externalTaskRuntimeRouting } from '../studio-external-task-tickets/external-task-runtime-routing'
import { mutateExternalTaskState } from '../studio-external-task-tickets/external-task-state-mutation'
import { mutateExternalTaskComment } from '../studio-external-task-tickets/external-task-comment-mutation'
import type { RuntimeLinearCommentCommands } from '../runtime/runtime-linear-comment-commands'
import { ipcMain } from 'electron'
import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { readExternalTask } from '../studio-external-task-tickets/external-task-provider'
import { readStudioTicketProject } from '../studio-tickets/studio-ticket-project-ref'

export function registerStudioExternalTaskTicketHandlers(
  store: Store,
  runtime: Pick<RoomV2Runtime, 'getStatus' | 'repository'> &
    Partial<Pick<RoomV2Runtime, 'tickets'>>,
  linear: Pick<RuntimeLinearCommentCommands, 'linearIssueAddComment'> | null = null,
  userDataPath?: string,
  automations?: Pick<AutomationService, 'deliverEvent'>
) {
  const remote = userDataPath ? externalTaskRuntimeRouting(userDataPath) : null
  const owner = () => {
    if (!runtime.getStatus().ready || !runtime.tickets?.externalTasks) {
      throw new Error('studio_external_task_unavailable')
    }
    const service = runtime.tickets.externalTasks
    service.bindSource({
      read: (source) => {
        if (source.context.hostId.startsWith('runtime:')) {
          if (!remote) {
            throw new Error('studio_external_task_runtime_owner_required')
          }
          return remote.read(source)
        }
        return readExternalTask(store, source)
      },
      validateProject: (projectRef) => {
        readStudioTicketProject({ projectRef }, store)
      }
    })
    if (automations) {
      service.bindSourceEvents((snapshot) => deliverExternalTaskSourceEvent(automations, snapshot))
    }
    return service
  }
  const writebacks = () => {
    const source = owner()
    const queue = runtime.tickets?.approvals
    if (!queue) {
      throw new Error('studio_external_writeback_queue_unavailable')
    }
    return source.bindWritebacks({
      queue,
      repository: runtime.repository,
      mutate: (attempt) => {
        if (attempt.source.context.hostId.startsWith('runtime:')) {
          if (!remote) {
            throw new Error('studio_external_task_runtime_owner_required')
          }
          return remote.mutate(attempt)
        }
        return attempt.intent.kind === 'comment'
          ? mutateExternalTaskComment(store, attempt, linear)
          : mutateExternalTaskState(store, attempt)
      }
    })
  }
  if (runtime.getStatus().ready && runtime.tickets?.externalTasks && runtime.tickets.approvals) {
    writebacks()
  }
  ipcMain.handle('studioExternalTasks:writebackPreview', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return writebacks().preview(input)
  })
  ipcMain.handle('studioExternalTasks:requestWriteback', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return writebacks().request(input)
  })
  ipcMain.handle('studioExternalTasks:reconcileWriteback', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const request = StudioExternalTaskReadSchema.parse(input)
    const service = writebacks()
    await service.reconcile(request.ticketId)
    return service.preview(request)
  })
  ipcMain.handle('studioExternalTasks:import', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return owner().import(input)
  })
  ipcMain.handle('studioExternalTasks:readSource', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return owner().readSource(input)
  })
}
