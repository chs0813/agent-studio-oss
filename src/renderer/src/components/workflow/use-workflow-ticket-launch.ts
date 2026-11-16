import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import type { WorkflowTicketLaunchDraft } from '@/store/workflow-ticket-launch-draft'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import type {
  StudioWorkflowCreateTicket,
  StudioWorkflowPreview,
  StudioWorkflowRunRequest
} from '../../../../shared/agent-studio/studio-workflow-execution'
import { isWorkflowTicketRun } from '../../../../shared/agent-studio/studio-workflow-ticket-binding'

type Preview = { request: StudioWorkflowRunRequest; result: StudioWorkflowPreview }
export function useWorkflowTicketLaunch() {
  const drafts = useAppStore((state) => state.workflowTicketLaunchDrafts)
  const remember = useAppStore((state) => state.rememberWorkflowTicketLaunchDraft)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const active = useRef<string | null>(null)
  const inFlight = useRef(false)
  const epoch = useRef(0)
  const reads = useRef(0)
  const [ticket, setTicket] = useState<StudioTicket | null>(null)
  const [run, setRun] = useState<WorkflowRunRecord | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = drafts.find((entry) => entry.request.requestId === selectedId) ?? null
  const invalidate = useCallback(() => {
    epoch.current += 1
    setPreview(null)
  }, [])
  const fail = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause))
  }, [])
  const refresh = useCallback(
    async (entry: WorkflowTicketLaunchDraft): Promise<void> => {
      if (!entry.ticketId) {
        return
      }
      if (!window.api.workflow.getTicketV2) {
        fail(new Error('workflow_ticket_owner_unavailable'))
        return
      }
      const generation = ++reads.current
      setReading(true)
      try {
        const [next, execution] = await Promise.all([
          window.api.workflow.getTicketV2({ ticketId: entry.ticketId }),
          window.api.workflow.get(entry.workflowRunId)
        ])
        if (active.current !== entry.request.requestId || generation !== reads.current) {
          return
        }
        if (!next) {
          throw new Error('workflow_ticket_unavailable')
        }
        if (execution && !isWorkflowTicketRun(next, execution)) {
          throw new Error('workflow_ticket_run_binding_unverified')
        }
        setTicket(next)
        setRun(execution)
        setPreview((held) =>
          held?.request.expectedTicketUpdatedAt === next.updatedAt ? held : null
        )
      } catch (cause) {
        if (active.current === entry.request.requestId && generation === reads.current) {
          invalidate()
          fail(cause)
        }
      } finally {
        if (active.current === entry.request.requestId && generation === reads.current) {
          setReading(false)
        }
      }
    },
    [invalidate, fail]
  )
  function select(entry: WorkflowTicketLaunchDraft): void {
    if (active.current === entry.request.requestId) {
      void refresh(entry)
      return
    }
    reads.current += 1
    setReading(false)
    active.current = entry.request.requestId
    setSelectedId(entry.request.requestId)
    setTicket(null)
    setRun(null)
    setError(null)
    invalidate()
  }
  function showForm(): void {
    active.current = null
    reads.current += 1
    setSelectedId(null)
    setTicket(null)
    setRun(null)
    setReading(false)
    setError(null)
    invalidate()
  }
  useEffect(() => {
    if (!draft) {
      return
    }
    void refresh(draft)
    const stopTicket = window.api.workflow.onTicketChangedV2?.(() => {
      void refresh(draft)
    })
    const stopDirectory = window.api.managedAgents?.onDirectoryChanged?.(invalidate)
    return () => {
      stopTicket?.()
      stopDirectory?.()
    }
  }, [draft, refresh, invalidate])
  useEffect(
    () => () => {
      active.current = null
    },
    []
  )
  async function create(entry: WorkflowTicketLaunchDraft): Promise<void> {
    if (inFlight.current || entry.ticketId || !window.api.workflow.createTicketV2) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const next = await window.api.workflow.createTicketV2(entry.request)
      remember({ ...entry, ticketId: next.ticketId })
      if (active.current === entry.request.requestId) {
        setTicket(next)
      }
    } catch (cause) {
      if (active.current === entry.request.requestId) {
        fail(cause)
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  function createNew(request: Omit<StudioWorkflowCreateTicket, 'requestId'>): void {
    if (inFlight.current) {
      return
    }
    const existing = useAppStore
      .getState()
      .workflowTicketLaunchDrafts.find(
        (entry) =>
          entry.request.title === request.title &&
          entry.request.goal === request.goal &&
          entry.request.acceptance === request.acceptance &&
          JSON.stringify(entry.request.input) === JSON.stringify(request.input) &&
          entry.request.workflowId === request.workflowId &&
          entry.request.version === request.version &&
          entry.request.unitId === request.unitId &&
          (entry.request.projectId ?? null) === (request.projectId ?? null)
      )
    if (existing) {
      select(existing)
      return
    }
    const entry = {
      request: { ...request, requestId: crypto.randomUUID() },
      workflowRunId: crypto.randomUUID(),
      ticketId: null
    }
    remember(entry)
    select(entry)
    void create(entry)
  }
  async function inspect(): Promise<void> {
    if (!draft || !ticket || inFlight.current || !window.api.workflow.previewStartV2) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    invalidate()
    const generation = epoch.current
    try {
      const request: StudioWorkflowRunRequest = {
        workflowId: draft.request.workflowId,
        version: draft.request.version,
        workflowRunId: draft.workflowRunId,
        correlationId: ticket.ticketId,
        ticketId: ticket.ticketId,
        expectedTicketUpdatedAt: ticket.updatedAt,
        ...(draft.request.input === undefined ? {} : { input: draft.request.input })
      }
      const result = await window.api.workflow.previewStartV2(request)
      if (active.current === draft.request.requestId && generation === epoch.current) {
        setPreview({ request, result })
      }
    } catch (cause) {
      if (active.current === draft.request.requestId) {
        fail(cause)
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  async function start(): Promise<void> {
    if (
      !draft ||
      !preview?.result.ready ||
      !preview.result.previewHash ||
      !ticket ||
      inFlight.current ||
      !window.api.workflow.startV2 ||
      !window.api.workflow.getTicketV2
    ) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    const generation = epoch.current
    try {
      const next = await window.api.workflow.getTicketV2({ ticketId: ticket.ticketId })
      const existing = await window.api.workflow.get(draft.workflowRunId)
      if (!next) {
        throw new Error('workflow_ticket_unavailable')
      }
      if (existing) {
        if (!isWorkflowTicketRun(next, existing)) {
          throw new Error('workflow_ticket_run_binding_unverified')
        }
        if (active.current === draft.request.requestId) {
          setTicket(next)
          setRun(existing)
        }
        return
      }
      if (
        next.updatedAt !== preview.request.expectedTicketUpdatedAt ||
        generation !== epoch.current
      ) {
        invalidate()
        setTicket(next)
        throw new Error('workflow_preview_source_changed')
      }
      if (next.execution?.mode === 'workflow' && next.execution.workflowRunId) {
        throw new Error('workflow_start_result_unconfirmed')
      }
      await window.api.workflow.startV2({
        ...preview.request,
        previewHash: preview.result.previewHash
      })
      await refresh(draft)
    } catch (cause) {
      if (active.current === draft.request.requestId) {
        invalidate()
        fail(cause)
        await refresh(draft)
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const currentPreview =
    preview?.request.expectedTicketUpdatedAt === ticket?.updatedAt ? preview : null
  return {
    drafts,
    draft,
    ticket,
    run,
    preview: currentPreview,
    busy: busy || reading,
    error,
    select,
    showForm,
    createNew,
    retryCreate: () => draft && void create(draft),
    refresh: () => draft && void refresh(draft),
    inspect,
    start
  }
}
