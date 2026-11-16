import { useEffect, useState, type ComponentProps } from 'react'
import { translate } from '@/i18n/i18n'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import {
  StudioAgentWorkspacePreviewRequestSchema,
  type StudioAgentWorkspacePreview
} from '../../../../shared/studio-agent-workspace'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { useManagedAgentCreationProfile } from './use-managed-agent-creation-profile'
import { ManagedAgentWorkspaceField } from './ManagedAgentWorkspaceField'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'

type PreviewState = {
  key: string | null
  value: StudioAgentWorkspacePreview | null
  error?: string
}

export function ManagedAgentWorkspaceSection({
  creation,
  agent,
  field,
  repoId,
  workspaceLabel
}: {
  creation: ReturnType<typeof useManagedAgentCreationProfile>
  agent: Pick<ManagedAgentInstance, 'id' | 'displayName' | 'system'>
  field: ComponentProps<typeof ManagedAgentWorkspaceField>
  repoId?: string | null
  workspaceLabel: string
}) {
  const parsed =
    field.mode !== 'current' && creation.supportsDepartmentWorkspace && creation.snapshot
      ? StudioAgentWorkspacePreviewRequestSchema.safeParse({
          agentId: agent.id,
          displayName: agent.displayName,
          system: agent.system,
          workspaceId: field.workspaceId,
          mode: field.mode,
          department: creation.department,
          roleIds: creation.profile?.assignments.flatMap((row) => row.roleIds) ?? [],
          ...(repoId ? { repoId } : {}),
          expectedRevision: creation.snapshot.revision
        })
      : null
  const key = parsed?.success ? JSON.stringify(parsed.data) : null
  const [state, setState] = useState<PreviewState>({ key: null, value: null })
  useEffect(() => {
    const api = window.api?.managedAgents?.previewWorkspace
    setState({ key, value: null })
    if (!key || !api) {
      return
    }
    let current = true
    const timer = setTimeout(() => {
      const request = StudioAgentWorkspacePreviewRequestSchema.parse(JSON.parse(key))
      void api(request)
        .then((value) => {
          if (current) {
            setState({ key, value })
          }
        })
        .catch((error: unknown) => {
          if (current) {
            setState({ key, value: null, error: managedAgentRegistryFailure(error) })
          }
        })
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [key])
  const preview = state.key === key ? state.value : null
  const error = state.key === key ? state.error : null
  const projects = creation.snapshot?.projects ?? []
  return (
    <details className="border-t border-border pt-3 text-sm" data-create-agent-more>
      <summary className="cursor-pointer font-medium">
        {copy('more')}{' '}
        <span className="font-normal text-muted-foreground">
          · {copy('workspace')}：{preview?.workspacePath ?? workspaceLabel}
          {creation.snapshot
            ? ` · ${copy('project')}：${projects.find((entry) => entry.id === creation.projectId)?.displayName ?? copy('noProject')}`
            : ''}
        </span>
      </summary>
      <div className="mt-3 grid gap-4">
        <ManagedAgentWorkspaceField {...field} />
        {preview ? (
          <div
            className="grid gap-1 text-xs text-muted-foreground"
            role="status"
            data-agent-workspace-preview
          >
            <span>
              {translate(
                'agentStudio.createAgent.workspacePreview',
                '预计工作目录（创建时重新核对）'
              )}
            </span>
            <code className="break-all rounded-md bg-muted p-2">{preview.workspacePath}</code>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        {creation.snapshot ? (
          <label className="grid gap-1.5">
            <span className="font-medium">{copy('project')}</span>
            <select
              aria-label={copy('project')}
              data-create-agent-project
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring"
              value={creation.projectId ?? ''}
              disabled={field.disabled}
              onChange={(event) => creation.setProjectId(event.target.value || null)}
            >
              <option value="">{copy('noProject')}</option>
              {projects.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.displayName}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </details>
  )
}
