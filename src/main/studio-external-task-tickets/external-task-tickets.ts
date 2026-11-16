import { externalTaskAutomationSourceId } from './external-task-source-events'
import { externalTaskIdentity } from './external-task-ticket-source'
import { StudioExternalTaskWritebacks } from './external-task-writebacks'
import { externalTaskHash } from './external-task-hash'
import {
  StudioExternalTaskSourceSchema,
  StudioExternalTaskImportSchema,
  StudioExternalTaskReadSchema,
  type StudioExternalTaskSnapshot,
  type StudioExternalTaskSourceSelector
} from '../../shared/studio-external-task-ticket'
import { areTaskSourceContextsEqual } from '../../shared/task-source-context'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'

export type StudioExternalTaskTicketDependencies = {
  store: Pick<StudioTicketStore, 'get' | 'update' | 'list'>
  tickets: Pick<StudioTicketService, 'open'>
  read?: (source: StudioExternalTaskSourceSelector) => Promise<StudioExternalTaskSnapshot>
  validateProject?: (reference: NonNullable<StudioTicket['projectRef']>) => void
  readReference?: (refId: string) => unknown
  sourceRead?: (snapshot: StudioExternalTaskSnapshot) => Promise<void>
  now?: () => Date
}

/** Tasks remain provider-owned. This owner adds only the work ticket and verifies its original source. */
export class StudioExternalTaskTickets {
  writebacks: StudioExternalTaskWritebacks | null = null
  bindWritebacks(
    input: Omit<ConstructorParameters<typeof StudioExternalTaskWritebacks>[0], 'store' | 'source'>
  ) {
    return (this.writebacks ??= new StudioExternalTaskWritebacks({
      ...input,
      store: this.deps.store,
      source: this,
      readReference: this.deps.readReference
    }))
  }
  constructor(private readonly deps: StudioExternalTaskTicketDependencies) {}
  bindSource(
    source: Required<Pick<StudioExternalTaskTicketDependencies, 'read' | 'validateProject'>>
  ) {
    Object.assign(this.deps, source)
  }
  private validateProject(reference: NonNullable<StudioTicket['projectRef']>) {
    if (!this.deps.validateProject) {
      throw new Error('studio_external_task_source_unavailable')
    }
    this.deps.validateProject(reference)
  }
  async import(raw: unknown): Promise<StudioTicket> {
    const input = StudioExternalTaskImportSchema.parse(raw)
    this.validateProject(input.projectRef)
    const source = await this.readVerified({ context: input.sourceContext, item: input.item })
    const at = (this.deps.now?.() ?? new Date()).toISOString()
    const ticketId = `ticket-external-${externalTaskHash(externalTaskIdentity(source.source)).slice(0, 32)}`
    const previous = this.deps.store.get(ticketId)
    if (previous) {
      return previous
    }
    return this.deps.tickets.open({
      schemaVersion: 1,
      ticketId,
      kind: 'work',
      hire: null,
      staffing: null,
      parentTicketId: null,
      title: source.title.slice(0, 200),
      goal: input.goal ?? (source.body || source.title).slice(0, 4000),
      acceptance: input.acceptance ?? '交付可核对的结果，并说明外部任务的处理情况。',
      priority: 'normal',
      department: input.department,
      unitId: null,
      projectId: null,
      requester: { kind: 'operator' },
      source: source.source,
      projectRef: input.projectRef,
      ...(input.assignee ? { assignee: input.assignee } : {}),
      execution: { mode: 'direct' },
      status: 'waiting',
      waitingReason: 'department_missing',
      returns: 0,
      dispatch: null,
      report: null,
      reviewNote: null,
      taskContractIds: [],
      createdAt: at,
      updatedAt: at
    })
  }
  async readSource(raw: unknown): Promise<StudioExternalTaskSnapshot> {
    const { ticketId } = StudioExternalTaskReadSchema.parse(raw)
    const ticket = this.deps.store.get(ticketId)
    if (ticket?.source.kind !== 'external_issue') {
      throw new Error('studio_external_task_ticket_missing')
    }
    this.validateProject(ticket.projectRef ?? { projectId: '', repoId: '' })
    return this.readVerified(ticket.source)
  }
  async readPullRequest(ticketId: string, itemId: string) {
    const ticket = this.deps.store.get(ticketId)
    if (
      ticket?.source.kind !== 'external_issue' ||
      !['github', 'gitlab'].includes(ticket.source.context.provider)
    ) {
      throw new Error('studio_external_writeback_pr_reference_unsupported')
    }
    return this.readVerified({
      context: ticket.source.context,
      item: { kind: 'pull_request', id: itemId }
    })
  }
  bindSourceEvents(sourceRead: NonNullable<StudioExternalTaskTicketDependencies['sourceRead']>) {
    this.deps.sourceRead = sourceRead
  }
  private async readVerified(
    source: StudioExternalTaskSourceSelector
  ): Promise<StudioExternalTaskSnapshot> {
    if (!this.deps.read) {
      throw new Error('studio_external_task_source_unavailable')
    }
    const read = await this.deps.read(source)
    const verifiedSource = StudioExternalTaskSourceSchema.parse(read.source)
    const snapshot = {
      ...read,
      source: verifiedSource,
      automationSourceId: externalTaskAutomationSourceId(verifiedSource)
    }
    if (
      !areTaskSourceContextsEqual(source.context, snapshot.source.context) ||
      JSON.stringify(source.item) !== JSON.stringify(snapshot.source.item) ||
      (source.providerItemId !== undefined &&
        source.providerItemId !== snapshot.source.providerItemId) ||
      (source.executionOwnerRevision !== undefined &&
        source.executionOwnerRevision !== snapshot.source.executionOwnerRevision)
    ) {
      throw new Error('studio_external_task_source_changed')
    }
    await this.deps.sourceRead?.(snapshot)
    return snapshot
  }
}
