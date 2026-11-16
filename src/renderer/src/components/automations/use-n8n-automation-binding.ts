import { useEffect, useRef, useState } from 'react'
import type { N8nWorkflowSummary } from '../../../../shared/workflow-n8n-engine-types'
import type { AutomationDraft } from './AutomationEditorDialog'

export function useN8nAutomationBinding(
  active: boolean,
  onDraftChange: (updater: (current: AutomationDraft) => AutomationDraft) => void
) {
  const [workflows, setWorkflows] = useState<N8nWorkflowSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef({ value: 0 })
  const loadedConnection = useRef<string | null>(null)
  useEffect(() => {
    const requestState = generation.current
    let mounted = true
    if (!active) {
      return
    }
    const api = window.api?.n8nEngine
    if (!api?.getAutomationWorkflowRef) {
      setFailed(true)
      return
    }
    setLoading(true)
    setFailed(false)
    loadedConnection.current = null
    void api
      .getStatus()
      .then(async (status) => {
        if (!status.settings) {
          throw new Error('n8n_automation_service_unavailable')
        }
        const connectionId = status.settings.connectionId
        const page = await api.listWorkflows({ limit: 250 })
        if ((await api.getStatus()).settings?.connectionId !== connectionId) {
          throw new Error('n8n_automation_connection_changed')
        }
        if (mounted) {
          setWorkflows(page.data.filter((flow) => flow.active && !flow.isArchived))
          loadedConnection.current = connectionId
        }
      })
      .catch(() => {
        if (mounted) {
          setFailed(true)
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false)
        }
      })
    return () => {
      mounted = false
      requestState.value++
    }
  }, [active])
  const select = async (workflowId: string) => {
    const request = ++generation.current.value
    if (!workflowId) {
      onDraftChange((current) => ({
        ...current,
        workflowId: '',
        workflowVersion: '',
        workflowExecutionAuthority: 'n8n',
        workflowEngineConnectionId: undefined,
        workflowWebhookPath: undefined
      }))
      return
    }
    setLoading(true)
    setFailed(false)
    try {
      const api = window.api?.n8nEngine
      const settings = (await api.getStatus()).settings
      if (
        !settings ||
        settings.connectionId !== loadedConnection.current ||
        !api.getAutomationWorkflowRef
      ) {
        throw new Error('n8n_automation_service_unavailable')
      }
      const ref = await api.getAutomationWorkflowRef({
        connectionId: settings.connectionId,
        workflowId
      })
      if (generation.current.value !== request) {
        return
      }
      onDraftChange((current) => ({
        ...current,
        workflowId: ref.workflowId,
        workflowVersion: ref.version,
        workflowExecutionAuthority: 'n8n',
        workflowEngineConnectionId: ref.engineConnectionId,
        workflowWebhookPath: ref.webhookPath
      }))
    } catch {
      if (generation.current.value === request) {
        setFailed(true)
      }
    } finally {
      if (generation.current.value === request) {
        setLoading(false)
      }
    }
  }
  return { workflows, loading, failed, select }
}
