import type { AgentChatDestination } from '../../../../shared/ui-chrome-types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { workshopWorkflowCopy as copy } from '@/i18n/workshop-workflow-copy'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import {
  isN8nNativeTaskLive,
  isN8nNativeTaskUnverifiable,
  n8nNativeTaskControls
} from '../../../../shared/workflow-n8n-execution-controls'
import { N8nExecutionControlsDialog } from '../workflow-n8n/N8nExecutionControlsDialog'
import { scopedN8nControlApi } from '../workflow-n8n/n8n-scoped-control-api'
import { stageWorkshopSkillTask } from './workshop-skill-task'
import type { EaselWorkflowSourcePipeline } from '../../../../shared/media/easel-publication-pipeline'
import {
  startWorkshopN8nTask,
  readWorkshopN8nTask,
  type WorkshopN8nPointer,
  type WorkshopN8nReadResult,
  type WorkshopN8nApi
} from './workshop-n8n-task'
import { WorkshopRunStatus } from './WorkshopRunStatus'
import { deriveWorkshopRunView } from './workshop-run-view'
import {
  readWorkshopN8nPointer,
  saveWorkshopN8nPointer,
  clearWorkshopN8nPointer,
  readWorkshopRunStages,
  saveWorkshopRunStages
} from './workshop-n8n-pointer'

export function WorkshopWorkflowTask({
  workshopKey,
  workspaceId,
  prompt,
  sourcePipeline,
  destination,
  agent,
  api = window.api?.n8nEngine
}: {
  workshopKey: string
  workspaceId: string
  prompt: string | null
  sourcePipeline?: EaselWorkflowSourcePipeline
  destination?: AgentChatDestination
  agent: ManagedAgentInstance | null
  api?: WorkshopN8nApi
}): React.JSX.Element | null {
  const [pointer, setPointer] = useState(() => readWorkshopN8nPointer(workshopKey, workspaceId))
  const [result, setResult] = useState<WorkshopN8nReadResult>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const inFlight = useRef(false)
  const mounted = useMountedRef()
  const latest = useRef(pointer)
  const save = useCallback(
    (next: WorkshopN8nPointer) => {
      saveWorkshopN8nPointer(workshopKey, workspaceId, next)
      latest.current = next
      setPointer(next)
    },
    [workshopKey, workspaceId]
  )
  const controlsApi = useMemo(() => {
    if (!api?.executions || !pointer) {
      return null
    }
    const scoped = scopedN8nControlApi(api.executions, pointer.connectionId)
    return {
      ...scoped,
      retryExecution: async (id: string) => {
        const accepted = await scoped.retryExecution(id)
        save({ ...pointer, executionId: accepted.id })
        return accepted
      }
    }
  }, [api, pointer, save])
  const refresh = useCallback(async () => {
    if (!api || !latest.current) {
      return
    }
    const captured = latest.current
    try {
      const next = await readWorkshopN8nTask(api, captured)
      if (mounted.current && captured === latest.current) {
        setResult(next)
        setError(null)
      }
    } catch {
      if (mounted.current && captured === latest.current) {
        setResult(null)
        setError(copy('error'))
      }
    }
  }, [api, mounted])
  useEffect(() => {
    void refresh()
  }, [refresh])
  const nativeTasks = result ? n8nNativeTaskControls(result.controls) : []
  const unverifiable = nativeTasks.some(isN8nNativeTaskUnverifiable)
  const terminal =
    !!result &&
    ['success', 'error', 'canceled'].includes(result.controls.execution.status) &&
    !nativeTasks.some(isN8nNativeTaskLive) &&
    !unverifiable &&
    !result.controls.cancellationPending
  useEffect(() => {
    if (!pointer || terminal) {
      return
    }
    const timer = setInterval(() => void refresh(), 3000)
    return () => clearInterval(timer)
  }, [pointer, terminal, refresh])
  const runView = deriveWorkshopRunView(
    result?.controls ?? null,
    sourcePipeline?.stages ??
      readWorkshopRunStages(workshopKey, workspaceId) ?? [
        { id: 'production', title: copy('singleStage') }
      ]
  )
  function clearRun() {
    clearWorkshopN8nPointer(workshopKey, workspaceId)
    latest.current = null
    setPointer(null)
    setResult(null)
  }
  if (!prompt && !pointer) {
    return null
  }
  async function execute(mode: 'n8n' | 'draft') {
    if (!prompt || !agent || inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      if (mode === 'draft') {
        const taskPrompt = sourcePipeline
          ? `${destination === 'studio-easel' ? '仅检查和规划以下工作流资料，不直接执行跨阶段制作或发布、不代替流程中的人工确认。执行须使用 Studio 方法库与工单；n8n 仅作为流程中的连接器节点。' : '仅检查和规划以下工作流资料，不直接执行跨阶段制作或发布、不代替流程中的人工确认。执行须使用车间n8n工作流入口。'}\n${prompt}`
          : prompt
        await (destination
          ? stageWorkshopSkillTask(agent, taskPrompt, destination)
          : stageWorkshopSkillTask(agent, taskPrompt))
      } else if (api && !latest.current) {
        if (sourcePipeline) {
          saveWorkshopRunStages(workshopKey, workspaceId, sourcePipeline.stages)
        }
        await startWorkshopN8nTask(api, agent, prompt, save, sourcePipeline)
        await refresh()
      }
    } catch (cause) {
      if (mounted.current) {
        const message = cause instanceof Error ? cause.message : ''
        setError(
          copy(
            mode === 'draft'
              ? 'draftError'
              : message === 'easel_n8n_connection_required'
                ? 'unavailable'
                : message === 'easel_n8n_admission_unavailable'
                  ? 'admission'
                  : 'error'
          )
        )
      }
    } finally {
      inFlight.current = false
      if (mounted.current) {
        setBusy(false)
      }
    }
  }
  const refs = result?.outputs?.outputs.flatMap((entry) => entry.receipt.artifactRefs) ?? []
  return (
    <section
      className="shrink-0 space-y-2 border-b border-border px-5 py-3 text-sm"
      data-workshop-workflow
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{copy(prompt ? 'title' : 'restored')}</span>
        {destination !== 'studio-easel' ? (
          <Button
            size="sm"
            disabled={
              !prompt ||
              !agent ||
              !api?.runs ||
              !api.studioImports ||
              !api.executions ||
              !!pointer ||
              busy
            }
            onClick={() => void execute('n8n')}
          >
            {copy('run')}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={!prompt || !agent || !!pointer || busy}
          onClick={() => void execute('draft')}
        >
          {copy('draft')}
        </Button>
        {pointer && (
          <Button size="sm" variant="outline" onClick={() => void refresh()}>
            {copy('refresh')}
          </Button>
        )}
        {terminal && (
          <Button size="sm" variant="ghost" onClick={clearRun}>
            {copy('finished')}
          </Button>
        )}
      </div>
      {prompt && !agent && <p className="text-muted-foreground">{copy('select')}</p>}
      {(destination !== 'studio-easel' || pointer) &&
        (!api?.runs || !api.studioImports || !api.executions) && (
          <p className="text-muted-foreground">{copy('unavailable')}</p>
        )}
      {prompt && (
        <details>
          <summary className="cursor-pointer">{copy('review')}</summary>
          {sourcePipeline && (
            <ol className="mt-2 list-inside list-decimal space-y-1">
              {sourcePipeline.stages.map((stage) => (
                <li key={stage.id}>
                  {stage.title}
                  {stage.approvalAfter ? ` · ${stage.approvalAfter.prompt}` : ''}
                </li>
              ))}
            </ol>
          )}
          <pre className="scrollbar-sleek mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-xs">
            {prompt}
          </pre>
        </details>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {pointer && (
        <WorkshopRunStatus
          view={runView}
          onReview={controlsApi ? () => setReviewOpen(true) : undefined}
          onRestart={terminal ? clearRun : undefined}
        />
      )}
      {result && controlsApi && reviewOpen && (
        <N8nExecutionControlsDialog
          api={controlsApi}
          run={result.controls.execution}
          initiallyOpen
          onClosed={() => setReviewOpen(false)}
          onChanged={() => void refresh()}
        />
      )}
      {result && controlsApi && (
        <N8nExecutionControlsDialog
          api={controlsApi}
          run={result.controls.execution}
          onChanged={() => void refresh()}
        />
      )}
      {result?.outputs && (
        <div>
          <p className="font-medium">{copy('outputs')}</p>
          {refs.length ? (
            <ul className="mt-1 space-y-1">
              {refs.map((ref) => (
                <li key={ref.refId} className="break-all text-xs">
                  {ref.uri} · {ref.mediaType} · {ref.sha256}
                </li>
              ))}
            </ul>
          ) : (
            <p>{copy('emptyOutputs')}</p>
          )}
        </div>
      )}
    </section>
  )
}
