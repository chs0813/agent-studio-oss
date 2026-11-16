import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { openEaselOutputViewer } from './easel-output-viewer'
import { easelOutputViewerRequestSchema } from '../../../../shared/media/easel-output-viewer'
import { easelContentResultSchema } from '../../../../shared/media/easel-content-results'
import { easelConversationReadSchemas } from '../../../../shared/media/easel-conversation'
import {
  easelAccountReadSchema,
  easelAccountResultSchema
} from '../../../../shared/media/easel-platform-accounts'
import type { PanelActionCall } from '../right-sidebar/plugin-panel-bridge-host'
import type { N8nReviewTaskDraft } from '../../../../shared/workflow-n8n-review-task'
import type { EaselWorkflowSourcePipeline } from '../../../../shared/media/easel-publication-pipeline'

export function useEaselPreparedTask(
  workshopKey: string | undefined,
  workspaceId: string,
  onClose: () => void,
  capabilityId?: string
) {
  const scope = useMemo(
    () => ({ workshopKey, workspaceId, capabilityId }),
    [workshopKey, workspaceId, capabilityId]
  )
  const currentScope = useRef<typeof scope | null>(scope)
  const [preparedTask, setPreparedTask] = useState<{
    scope: typeof scope
    prompt: string
    workspacePath?: string
    reviewDraft?: N8nReviewTaskDraft | null
    sourcePipeline?: EaselWorkflowSourcePipeline
  } | null>(null)
  const handleActionResult = useCallback(
    async (call: PanelActionCall, value: unknown) => {
      if (
        currentScope.current !== scope ||
        !scope.workshopKey ||
        (call.action !== 'content.read' &&
          call.action !== 'content.write' &&
          call.action !== 'easel.accounts.read')
      ) {
        return
      }
      if (call.action === 'easel.accounts.read') {
        const request = easelAccountReadSchema.safeParse(call.params)
        const result = easelAccountResultSchema.safeParse(value)
        if (
          request.success &&
          request.data.operation === 'accounts.auth.prepare' &&
          result.success &&
          result.data.kind === 'account_auth_task'
        ) {
          setPreparedTask({ scope, prompt: result.data.prompt })
        }
        return
      }
      const result = easelContentResultSchema.safeParse(value)
      const viewerRequest =
        call.action === 'content.read' && easelOutputViewerRequestSchema.safeParse(call.params)
      if (
        viewerRequest &&
        viewerRequest.success &&
        result.success &&
        result.data.value.kind === 'output_viewer' &&
        result.data.value.path === viewerRequest.data.path
      ) {
        openEaselOutputViewer(result.data.value, scope.workspaceId)
        return onClose()
      }
      if (
        result.success &&
        (result.data.value.kind === 'skill_task' ||
          result.data.value.kind === 'planning_task' ||
          result.data.value.kind === 'script_task' ||
          result.data.value.kind === 'workflow_task' ||
          result.data.value.kind === 'conversation_task')
      ) {
        if (result.data.value.kind === 'workflow_task') {
          setPreparedTask({
            scope,
            prompt: result.data.value.prompt,
            workspacePath: result.data.value.workspacePath,
            sourcePipeline: result.data.value.sourcePipeline,
            reviewDraft: result.data.value.reviewDraft
              ? { ...result.data.value.reviewDraft, sourceInput: result.data.value.input }
              : result.data.value.reviewDraft
          })
        } else if (result.data.value.kind === 'conversation_task') {
          const request = easelConversationReadSchemas[1].safeParse(call.params)
          const source = result.data.value.source
          if (
            call.action !== 'content.read' ||
            !request.success ||
            request.data.assetId !== (source?.assetId ?? null) ||
            request.data.sessionId !== (source?.sessionId ?? null) ||
            request.data.storageKey !== (source?.storageKey ?? null)
          ) {
            return
          }
          setPreparedTask({
            scope,
            prompt: result.data.value.prompt,
            workspacePath: result.data.value.workspacePath
          })
        } else {
          setPreparedTask({ scope, prompt: result.data.value.prompt })
        }
      }
    },
    [scope, onClose]
  )
  useEffect(() => {
    currentScope.current = scope
    setPreparedTask(null)
    return () => {
      currentScope.current = null
    }
  }, [scope])

  return { scope, preparedTask, handleActionResult }
}
