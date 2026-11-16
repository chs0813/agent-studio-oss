import type { StudioExternalTaskImport } from '../../../shared/studio-external-task-ticket'
import type { StudioExternalWritebackRequest } from '../../../shared/studio-external-task-writeback'

/** Transport configuration and references only; original owners supply ticket and approval facts. */
export type ExternalTaskTicketDraft = {
  key: string
  request: StudioExternalTaskImport
  ticketId: string | null
}
export type ExternalTaskWritebackDraft = { request: StudioExternalWritebackRequest }
