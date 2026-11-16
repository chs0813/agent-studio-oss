import { useEaselPreparedTask } from './use-easel-prepared-task'
import { translate } from '@/i18n/i18n'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Factory } from 'lucide-react'
import { Button } from '@/components/ui/button'
import PluginPanel from '@/components/right-sidebar/PluginPanel'
import { translateFactory } from '@/i18n/factory-copy'
import { translateProjectExtension } from '@/i18n/project-extension-copy'
import { useAppStore } from '@/store'
import { ensurePluginPanelsLoaded, usePluginPanelsStore } from '@/store/plugin-panels'
import { collectWorkshops, type WorkshopCatalogueEntry } from './workshop-catalogue'
import { WorkshopRoleAgents } from './WorkshopRoleAgents'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import { WorkshopWorkflowTask } from './WorkshopWorkflowTask'
import { WorkshopReviewTask } from './WorkshopReviewTask'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { normalizeRuntimePathForComparison } from '../../../../shared/cross-platform-path'

function unavailableReason(workshop: WorkshopCatalogueEntry): string {
  switch (workshop.status) {
    case 'pending':
    case 'disabled':
    case 'errored':
    case 'invalid':
      return translateFactory(workshop.status)
    case 'running':
    case 'restarting':
    case 'idle':
      return translateFactory('unavailable')
  }
}

export function SuperFactoryPage({
  title,
  onClose
}: { title?: string; onClose?: () => void } = {}): React.JSX.Element {
  const plugins = usePluginPanelsStore((state) => state.plugins)
  const fetchStatus = usePluginPanelsStore((state) => state.fetchStatus)
  const fetchPlugins = usePluginPanelsStore((state) => state.fetchPlugins)
  const close = useAppStore((state) => state.closeProjectExtension)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [selectedAgent, setSelectedAgent] = useState<ManagedAgentInstance | null>(null)
  const workshops = useMemo(() => collectWorkshops(plugins), [plugins])
  const selected = workshops.find((workshop) => workshop.key === selectedKey && workshop.available)
  const workspaceId =
    useAppStore((state) => state.activeWorktreeId) ?? FLOATING_TERMINAL_WORKTREE_ID
  const { scope, preparedTask, handleActionResult } = useEaselPreparedTask(
    selected?.key,
    workspaceId,
    onClose ?? close
  )
  useEffect(() => {
    ensurePluginPanelsLoaded()
  }, [])
  const workspaceMismatch =
    preparedTask?.scope === scope &&
    preparedTask.workspacePath &&
    selectedAgent &&
    (!selectedAgent.workspacePath ||
      normalizeRuntimePathForComparison(selectedAgent.workspacePath) !==
        normalizeRuntimePathForComparison(preparedTask.workspacePath))

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-background" data-super-factory>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
        <Factory className="size-5 text-muted-foreground" />
        <h1 className="flex-1 text-base font-semibold tracking-tight">
          {selected?.title ?? title ?? translateProjectExtension('superFactory')}
        </h1>
        <Button
          variant="ghost"
          size="sm"
          onClick={selected ? () => setSelectedKey(null) : (onClose ?? close)}
        >
          <ArrowLeft className="size-4" />
          {selected ? translateFactory('back') : translateProjectExtension('backToProject')}
        </Button>
      </header>
      {selected ? (
        <div className="flex min-h-0 flex-1 flex-col" data-workshop-key={selected.key}>
          {selected.capabilities.includes('agents.roles') && (
            <WorkshopRoleAgents key={selected.key} onSelectedAgentChange={setSelectedAgent} />
          )}
          {selected.capabilities.includes('agents.roles') && (
            <WorkshopWorkflowTask
              key={`${selected.key}:${workspaceId}`}
              workshopKey={selected.key}
              workspaceId={workspaceId}
              prompt={preparedTask?.scope === scope ? preparedTask.prompt : null}
              sourcePipeline={
                preparedTask?.scope === scope ? preparedTask.sourcePipeline : undefined
              }
              agent={workspaceMismatch ? null : selectedAgent}
            />
          )}
          {workspaceMismatch && (
            <p role="alert" className="px-5 py-2 text-sm text-destructive">
              {translate(
                'agentStudio.factory.agentWorkspaceMismatch',
                'Select an Agent in this workflow’s workspace.'
              )}
            </p>
          )}
          {preparedTask?.scope === scope &&
            preparedTask.reviewDraft !== undefined &&
            selectedAgent &&
            !workspaceMismatch && (
              <WorkshopReviewTask
                draft={
                  preparedTask.reviewDraft
                    ? { ...preparedTask.reviewDraft, executorAgentId: selectedAgent.id }
                    : null
                }
              />
            )}
          <PluginPanel
            key={`${selected.tabKey}:${workspaceId}`}
            tabKey={selected.tabKey}
            executionWorkspace={
              workspaceId === FLOATING_TERMINAL_WORKTREE_ID ? undefined : `id:${workspaceId}`
            }
            onActionResult={
              selected.capabilities.includes('agents.roles') ? handleActionResult : undefined
            }
          />
        </div>
      ) : (
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-5">
          <p className="mb-5 text-sm text-muted-foreground">{translateFactory('description')}</p>
          {fetchStatus === 'idle' || fetchStatus === 'loading' ? (
            <p role="status">{translateFactory('loading')}</p>
          ) : fetchStatus === 'error' ? (
            <div role="alert">
              <p>{translateFactory('loadError')}</p>
              <Button variant="outline" className="mt-3" onClick={() => void fetchPlugins()}>
                {translateFactory('retry')}
              </Button>
            </div>
          ) : workshops.length === 0 ? (
            <div className="rounded-lg border border-border p-6">
              <h2 className="font-medium">{translateFactory('empty')}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {translateFactory('emptyDescription')}
              </p>
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => {
                  const state = useAppStore.getState()
                  state.openSettingsTarget({ pane: 'plugins', repoId: null })
                  state.openSettingsPage()
                }}
              >
                {translateFactory('pluginSettings')}
              </Button>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {workshops.map((workshop) => (
                <article key={workshop.key} className="rounded-lg border border-border p-4">
                  <p className="text-xs text-muted-foreground">{workshop.pluginName}</p>
                  <h2 className="mt-1 font-medium">{workshop.title}</h2>
                  {workshop.description ? (
                    <p className="mt-2 text-sm text-muted-foreground">{workshop.description}</p>
                  ) : null}
                  <Button
                    className="mt-4"
                    variant="outline"
                    disabled={!workshop.available}
                    onClick={() => setSelectedKey(workshop.key)}
                  >
                    {translateFactory('open')}
                  </Button>
                  {!workshop.available ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {unavailableReason(workshop)}
                    </p>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
