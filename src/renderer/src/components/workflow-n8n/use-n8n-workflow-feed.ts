import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  N8nEngineApi,
  N8nEngineStatus,
  N8nPage,
  N8nWorkflowSummary,
  N8nExecutionSummary
} from '../../../../shared/workflow-n8n-engine-types'

const emptyWorkflows: N8nPage<N8nWorkflowSummary> = { data: [], nextCursor: null }
const emptyExecutions: N8nPage<N8nExecutionSummary> = { data: [], nextCursor: null }

/** Definitions and execution state are always read from n8n; no local flow ledger. */
export function useN8nWorkflowFeed(
  api: N8nEngineApi | undefined,
  name: string,
  workflowId: string | null
) {
  const [status, setStatus] = useState<N8nEngineStatus | null>(null)
  const [workflows, setWorkflows] = useState(emptyWorkflows)
  const [executions, setExecutions] = useState(emptyExecutions)
  const [runningExecutions, setRunningExecutions] = useState(emptyExecutions)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const connectionId = useRef<string | null>(null)
  const refresh = useCallback(async () => {
    const current = ++generation.current
    setBusy(true)
    setFailed(false)
    try {
      if (!api) {
        throw new Error('n8n_api_unavailable')
      }
      const nextStatus = await api.getStatus()
      if (current !== generation.current) {
        return
      }
      if (connectionId.current !== (nextStatus.settings?.connectionId ?? null)) {
        setWorkflows(emptyWorkflows)
        setExecutions(emptyExecutions)
        setRunningExecutions(emptyExecutions)
        connectionId.current = nextStatus.settings?.connectionId ?? null
      }
      setStatus(nextStatus)
      if (!nextStatus.settings || !nextStatus.hasCredential) {
        setWorkflows(emptyWorkflows)
        setExecutions(emptyExecutions)
        setRunningExecutions(emptyExecutions)
        return
      }
      const [definitions, runs, running] = await Promise.all([
        api.listWorkflows({ limit: 100, ...(name ? { name } : {}) }),
        api.listExecutions({ limit: 100, ...(workflowId ? { workflowId } : {}) }),
        // The original public API excludes running executions unless explicitly requested.
        api.listExecutions({ status: 'running', limit: 100, ...(workflowId ? { workflowId } : {}) })
      ])
      if (current === generation.current) {
        setWorkflows(definitions)
        setExecutions(runs)
        setRunningExecutions(running)
      }
    } catch {
      if (current === generation.current) {
        setFailed(true)
      }
    } finally {
      if (current === generation.current) {
        setBusy(false)
      }
    }
  }, [api, name, workflowId])
  const invalidate = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    setWorkflows(emptyWorkflows)
    setExecutions(emptyExecutions)
    setRunningExecutions(emptyExecutions)
    void refresh()
    return invalidate
  }, [refresh, invalidate])
  const loadMore = async (kind: 'workflows' | 'executions' | 'running') => {
    const cursor =
      kind === 'workflows'
        ? workflows.nextCursor
        : kind === 'running'
          ? runningExecutions.nextCursor
          : executions.nextCursor
    if (!api || !cursor || busy) {
      return
    }
    const current = generation.current
    setBusy(true)
    try {
      if (kind === 'workflows') {
        const next = await api.listWorkflows({ cursor, limit: 100, ...(name ? { name } : {}) })
        if (current === generation.current) {
          setWorkflows((previous) => ({
            ...next,
            data: [
              ...previous.data,
              ...next.data.filter((item) => !previous.data.some((old) => old.id === item.id))
            ]
          }))
        }
      } else {
        const next = await api.listExecutions({
          cursor,
          limit: 100,
          ...(kind === 'running' ? { status: 'running' as const } : {}),
          ...(workflowId ? { workflowId } : {})
        })
        if (current === generation.current) {
          const update = kind === 'running' ? setRunningExecutions : setExecutions
          update((previous) => ({
            ...next,
            data: [
              ...previous.data,
              ...next.data.filter((item) => !previous.data.some((old) => old.id === item.id))
            ]
          }))
        }
      }
    } catch {
      if (current === generation.current) {
        setFailed(true)
      }
    } finally {
      if (current === generation.current) {
        setBusy(false)
      }
    }
  }
  const visibleExecutions = [
    ...runningExecutions.data,
    ...executions.data.filter(
      (run) => !runningExecutions.data.some((active) => active.id === run.id)
    )
  ]
  const advancing = visibleExecutions.some((run) =>
    ['new', 'running', 'waiting'].includes(run.status)
  )
  useEffect(() => {
    if (!advancing || busy || failed) {
      return
    }
    const timer = window.setTimeout(() => void refresh(), 5_000)
    return () => window.clearTimeout(timer)
  }, [advancing, busy, failed, refresh])
  return {
    status,
    workflows,
    executions: { ...executions, data: visibleExecutions },
    runningCursor: runningExecutions.nextCursor,
    busy,
    failed,
    refresh,
    loadMore
  }
}
