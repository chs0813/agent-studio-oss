import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { n8nReviewTaskCopy as copy, n8nReviewTaskFailure } from '@/i18n/n8n-review-task-copy'
import {
  N8nReviewTaskCreateSchema,
  type N8nReviewTaskApi,
  type N8nReviewTaskDraft,
  type N8nReviewTaskOptions
} from '../../../../shared/workflow-n8n-review-task'
import { N8nReviewTaskSelect } from './N8nReviewTaskSelect'
import { useMountedRef } from '@/hooks/useMountedRef'
import { N8nReviewTaskWorkspaces } from './N8nReviewTaskWorkspaces'

export function N8nReviewTaskForm({
  api,
  options,
  onCreated,
  draft
}: {
  api: N8nReviewTaskApi
  options: N8nReviewTaskOptions
  onCreated(): void
  draft?: N8nReviewTaskDraft
}): React.JSX.Element {
  const mounted = useMountedRef()
  const [projectId, setProjectId] = useState('')
  const [roomId, setRoomId] = useState('')
  const [title, setTitle] = useState(draft?.title ?? '')
  const [prompt, setPrompt] = useState(draft?.prompt ?? '')
  const [criteria, setCriteria] = useState(draft?.reviewCriteria ?? '')
  const [coordinator, setCoordinator] = useState('')
  const [executor, setExecutor] = useState(draft?.executorAgentId ?? '')
  const [reviewer, setReviewer] = useState('')
  const [executorWorkspace, setExecutorWorkspace] = useState('')
  const [reviewerWorkspace, setReviewerWorkspace] = useState('')
  const [workspaceMode, setWorkspaceMode] = useState('auto')
  const [baseBranch, setBaseBranch] = useState('')
  const [maxRework, setMaxRework] = useState('2')
  const [authorized, setAuthorized] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [key] = useState(() => crypto.randomUUID())
  const members = options.rooms.find((room) => room.id === roomId)?.members ?? []
  const agents = members.map((agent) => ({
    id: agent.id,
    name: `${agent.name} (${agent.system})`,
    disabled: !agent.available
  }))
  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault()
        const request = N8nReviewTaskCreateSchema.safeParse({
          projectId,
          roomId,
          title,
          prompt,
          reviewCriteria: criteria,
          coordinatorAgentId: coordinator,
          executorAgentId: executor,
          reviewerAgentId: reviewer,
          ...(executorWorkspace ? { executorWorkspaceId: executorWorkspace } : {}),
          ...(reviewerWorkspace ? { reviewerWorkspaceId: reviewerWorkspace } : {}),
          ...(workspaceMode !== 'auto' ? { workspaceMode } : {}),
          ...(baseBranch.trim() ? { baseBranch: baseBranch.trim() } : {}),
          maxRework: Number(maxRework),
          authorizeCoordinator: authorized,
          idempotencyKey: key
        })
        if (!request.success) {
          setError(copy('invalid'))
          return
        }
        if (busy) {
          return
        }
        setBusy(true)
        setError(null)
        try {
          await api.create(request.data)
          if (mounted.current) {
            onCreated()
          }
        } catch (cause) {
          if (mounted.current) {
            setError(n8nReviewTaskFailure(cause))
          }
        } finally {
          if (mounted.current) {
            setBusy(false)
          }
        }
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <N8nReviewTaskSelect
          label={copy('project')}
          value={projectId}
          onChange={setProjectId}
          options={options.projects}
        />
        <N8nReviewTaskSelect
          label={copy('room')}
          value={roomId}
          onChange={(value) => {
            setRoomId(value)
            setCoordinator('')
            setExecutor(
              options.rooms
                .find((room) => room.id === value)
                ?.members.some((member) => member.id === draft?.executorAgentId && member.available)
                ? (draft?.executorAgentId ?? '')
                : ''
            )
            setReviewer('')
          }}
          options={options.rooms.map((room) => ({ id: room.id, name: room.title }))}
        />
      </div>
      <label className="block space-y-1 text-sm">
        <span>{copy('title')}</span>
        <Input
          aria-label={copy('title')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{copy('prompt')}</span>
        <Textarea
          aria-label={copy('prompt')}
          value={draft?.sourceInput ?? prompt}
          readOnly={draft?.sourceInput !== undefined}
          onChange={(e) => {
            if (draft?.sourceInput === undefined) {
              setPrompt(e.target.value)
            }
          }}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{copy('criteria')}</span>
        <Textarea
          aria-label={copy('criteria')}
          value={criteria}
          onChange={(e) => setCriteria(e.target.value)}
        />
      </label>
      {draft?.sourceInput !== undefined && (
        <p className="text-sm text-muted-foreground">{copy('preparedInput')}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <N8nReviewTaskSelect
          label={copy('executor')}
          value={executor}
          onChange={(value) => {
            if (!draft?.executorAgentId || value === draft.executorAgentId) {
              setExecutor(value)
            }
          }}
          options={agents.map((agent) => ({
            ...agent,
            disabled:
              agent.disabled ||
              Boolean(draft?.executorAgentId && agent.id !== draft.executorAgentId)
          }))}
        />
        <N8nReviewTaskSelect
          label={copy('reviewer')}
          value={reviewer}
          onChange={setReviewer}
          options={agents}
        />
        <N8nReviewTaskSelect
          label={copy('coordinator')}
          value={coordinator}
          onChange={setCoordinator}
          options={members.map((agent) => ({
            id: agent.id,
            name: `${agent.name} (${agent.system})`,
            disabled: !agent.coordinatorAvailable
          }))}
        />
      </div>
      <p className="text-xs text-muted-foreground">{copy('readiness')}</p>
      <N8nReviewTaskWorkspaces
        projectId={projectId}
        projectPolicy={
          options.projects.find((project) => project.id === projectId)?.taskWorkspacePolicy
        }
        mode={workspaceMode}
        onModeChange={setWorkspaceMode}
        baseBranch={baseBranch}
        onBaseBranchChange={setBaseBranch}
        executor={executorWorkspace}
        reviewer={reviewerWorkspace}
        onExecutorChange={setExecutorWorkspace}
        onReviewerChange={setReviewerWorkspace}
      />
      <N8nReviewTaskSelect
        label={copy('maxRework')}
        value={maxRework}
        onChange={setMaxRework}
        options={['0', '1', '2'].map((value) => ({ id: value, name: value }))}
      />
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={authorized}
          onCheckedChange={(value) => setAuthorized(value === true)}
          aria-label={copy('authorize')}
        />
        <span>{copy('authorize')}</span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || !authorized}>
        {copy('start')}
      </Button>
    </form>
  )
}
