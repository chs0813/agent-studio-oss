import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { organizationEditCopy as copy } from '@/i18n/managed-agent-organization-edit-copy'
import { ManagedAgentOrganizationGraph } from './ManagedAgentOrganizationGraph'
import { ManagedAgentOrganizationRelations } from './ManagedAgentOrganizationRelations'
import { ORGANIZATION_GRAPH_MEMBERSHIP_LIMIT } from './managed-agent-organization-graph'
import { useOrganizationEditSession } from './use-organization-edit-session'
import type { OrganizationAgent, OrganizationScope } from './managed-agent-organization-projection'
import type { useManagedAgentDirectoryGovernance } from './use-managed-agent-directory-governance'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

export function ManagedAgentOrganizationWorkspace({
  agents,
  scope,
  query,
  governance,
  instances,
  onSelect,
  onEditingChange
}: {
  agents: readonly OrganizationAgent[]
  scope: OrganizationScope
  query: string
  governance: ReturnType<typeof useManagedAgentDirectoryGovernance>
  instances: readonly ManagedAgentInstance[]
  onSelect: (id: string) => void
  onEditingChange: (editing: boolean) => void
}) {
  const projectId = scope === 'all' ? undefined : scope === 'unassigned' ? null : scope.projectId
  const editor = useOrganizationEditSession(
    projectId,
    governance.snapshot,
    governance.saveOrganization,
    instances
  )
  const [relationsOpen, setRelationsOpen] = useState(false)
  const editing = editor.session !== null
  useEffect(() => {
    onEditingChange(editing)
    return () => onEditingChange(false)
  }, [editing, onEditingChange])
  const unavailable = !window.api?.managedAgents?.saveOrganization
    ? copy('unsupported')
    : projectId === undefined
      ? copy('selectProject')
      : query.trim()
        ? copy('clearSearch')
        : agents.length > ORGANIZATION_GRAPH_MEMBERSHIP_LIMIT
          ? copy('tooMany')
          : agents.some((agent) => agent.memberships.some((entry) => entry.unavailable))
            ? copy('member')
            : ''
  const start = (mode: 'layout' | 'relations') => {
    editor.start(mode)
    setRelationsOpen(mode === 'relations')
  }
  const views = editor.session
    ? [
        ...(governance.snapshot?.organizationViews ?? []).filter(
          (entry) => entry.projectId !== projectId
        ),
        editor.session.present
      ]
    : (governance.snapshot?.organizationViews ?? [])
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-organization-workspace>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        {!editor.session ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-organization-edit-layout
              disabled={
                !!unavailable || !agents.length || !governance.snapshot || governance.loading
              }
              onClick={() => start('layout')}
            >
              {copy('layout')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-organization-edit-relations
              disabled={
                !!unavailable || !agents.length || !governance.snapshot || governance.loading
              }
              onClick={() => start('relations')}
            >
              {copy('relations')}
            </Button>
            {unavailable && <p className="text-xs text-muted-foreground">{unavailable}</p>}
          </>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">{copy('draft')}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-organization-undo
              disabled={!editor.session.past.length || editor.saving}
              onClick={editor.undo}
            >
              {copy('undo')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-organization-redo
              disabled={!editor.session.future.length || editor.saving}
              onClick={editor.redo}
            >
              {copy('redo')}
            </Button>
            {editor.session.mode === 'layout' ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={editor.saving}
                onClick={() => editor.edit((view) => ({ ...view, positions: [] }))}
              >
                {copy('arrange')}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={editor.saving}
                onClick={() => setRelationsOpen(true)}
              >
                {copy('relations')}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              data-organization-save
              disabled={!editor.dirty || editor.saving}
              onClick={() => void editor.save()}
            >
              {copy('save')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-organization-cancel
              disabled={editor.saving}
              onClick={editor.cancel}
            >
              {copy('cancel')}
            </Button>
          </>
        )}
      </div>
      {editor.error && (
        <div className="px-3 py-2">
          <p role="alert" className="text-sm text-destructive">
            {editor.error}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={editor.saving || governance.loading}
            data-organization-reload
            onClick={async () => {
              const latest = await governance.reload()
              if (latest && editor.session) {
                editor.start(editor.session.mode, latest)
              }
            }}
          >
            {copy('reload')}
          </Button>
        </div>
      )}
      {editor.saved && (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          {copy('saved')}
        </p>
      )}
      <ManagedAgentOrganizationGraph
        agents={agents}
        onSelect={onSelect}
        views={views}
        layoutEditing={editor.session?.mode === 'layout' && !editor.saving}
        onPosition={(position) =>
          editor.edit((view) => ({
            ...view,
            positions: [
              ...view.positions.filter((entry) => entry.agentId !== position.agentId),
              position
            ]
          }))
        }
      />
      {editor.session?.mode === 'relations' && (
        <ManagedAgentOrganizationRelations
          view={editor.session.present}
          members={agents.map((agent) => agent.instance)}
          open={relationsOpen}
          onOpenChange={setRelationsOpen}
          onChange={editor.edit}
          disabled={editor.saving}
        />
      )}
    </div>
  )
}
