import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { translate } from '@/i18n/i18n'
import { openN8nEditor } from './n8n-editor-navigation'
import { N8nEngineIntegrationCard } from '@/components/settings/N8nEngineIntegrationCard'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import { N8nWorkflowImportDialog } from './N8nWorkflowImportDialog'
import { useN8nWorkflowFeed } from './use-n8n-workflow-feed'
import { N8nExecutionControlsDialog } from './N8nExecutionControlsDialog'
import { N8nExecutionControlButton } from './N8nExecutionControlButton'
import { useN8nEditorNavigation } from './use-n8n-editor-navigation'
import { openN8nReviewTaskExecution } from './n8n-review-task-navigation'
import { N8nReviewTaskPanel } from './N8nReviewTaskPanel'
import { N8nTemplateMigrationDialog } from './N8nTemplateMigrationDialog'
import { n8nTemplateMigrationCopy } from '@/i18n/n8n-template-migration-copy'
import {
  scopedN8nControlApi,
  openScopedN8nExecution,
  type N8nExecutionSelection
} from './n8n-scoped-control-api'

export function N8nWorkflowWorkspace({
  api = window.api?.n8nEngine,
  openEditor = openN8nEditor,
  onCreateMethod
}: {
  api?: N8nEngineApi
  onCreateMethod?: () => void
  openEditor?: (url: string) => Promise<boolean>
}): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [name, setName] = useState('')
  const [workflowId, setWorkflowId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [migrationId, setMigrationId] = useState<string | null>(null)
  const [controlledRun, setControlledRun] = useState<N8nExecutionSelection | null>(null)
  const feed = useN8nWorkflowFeed(api, name, workflowId)
  const controlApi = useMemo(
    () =>
      controlledRun && api?.executions
        ? scopedN8nControlApi(api.executions, controlledRun.connectionId)
        : null,
    [controlledRun, api?.executions]
  )
  const { navigate, navigationFailed, setNavigationFailed } = useN8nEditorNavigation(
    feed.status?.settings?.baseUrl,
    openEditor
  )
  if (!api) {
    return (
      <p role="alert" className="p-4 text-sm text-muted-foreground">
        {translate(
          'agentStudio.n8nWorkflow.unavailable',
          'n8n integration is unavailable on this client.'
        )}
      </p>
    )
  }
  if (feed.status && (!feed.status.settings || !feed.status.hasCredential)) {
    return (
      <div className="p-4">
        <N8nEngineIntegrationCard api={api} />
        <Button variant="outline" className="mt-3" onClick={() => void feed.refresh()}>
          {translate('agentStudio.n8nWorkflow.refresh', 'Refresh workflows')}
        </Button>
      </div>
    )
  }
  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      data-n8n-workflow-workspace
      aria-busy={feed.busy}
    >
      <header className="flex flex-wrap items-center gap-2 border-b p-3">
        {onCreateMethod && (
          <Button onClick={onCreateMethod}>
            {translate('agentStudio.workflow.newWorkflow', 'New workflow')}
          </Button>
        )}
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setName(search.trim())
          }}
        >
          <Input
            aria-label={translate('agentStudio.n8nWorkflow.search', 'Search workflows')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Button type="submit" variant="outline">
            {translate('agentStudio.n8nWorkflow.search', 'Search workflows')}
          </Button>
        </form>
        <Button
          variant="outline"
          disabled={!feed.status?.hasCredential}
          onClick={() => void navigate('/workflow/new')}
        >
          {translate('agentStudio.n8nWorkflow.create', 'New workflow')}
        </Button>
        <Button
          variant="outline"
          disabled={!feed.status?.hasCredential}
          onClick={() => setImporting(true)}
        >
          {translate('agentStudio.n8nWorkflow.import', 'Import workflow')}
        </Button>
        <Button variant="ghost" disabled={feed.busy} onClick={() => void feed.refresh()}>
          {translate('agentStudio.n8nWorkflow.refresh', 'Refresh workflows')}
        </Button>
      </header>
      {api.reviewTasks ? (
        <N8nReviewTaskPanel
          api={api.reviewTasks}
          openExecution={(task) => {
            void openN8nReviewTaskExecution(api, task, openEditor).then((opened) =>
              setNavigationFailed(!opened)
            )
          }}
        />
      ) : null}
      {feed.failed ? (
        <p role="alert" className="p-3 text-sm text-destructive">
          {translate(
            'agentStudio.n8nWorkflow.loadFailed',
            'Unable to read n8n. Check the service connection and API permissions.'
          )}
        </p>
      ) : null}
      {navigationFailed ? (
        <p role="alert" className="p-3 text-sm text-destructive">
          {translate(
            'settings.n8nEngine.editorError',
            'Unable to open the n8n editor in this workspace.'
          )}
        </p>
      ) : null}
      <div className="scrollbar-sleek grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(220px,0.8fr)_minmax(320px,1.2fr)] lg:overflow-hidden">
        <aside className="scrollbar-sleek space-y-2 overflow-y-auto border-r p-3">
          <Button
            variant="ghost"
            aria-pressed={workflowId === null}
            onClick={() => setWorkflowId(null)}
          >
            {translate('agentStudio.n8nWorkflow.all', 'All workflows')}
          </Button>
          {feed.workflows.data.map((workflow) => (
            <div
              key={workflow.id}
              className="rounded-md border p-2"
              data-n8n-workflow-id={workflow.id}
            >
              <button
                type="button"
                className="w-full rounded-sm text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                aria-pressed={workflow.id === workflowId}
                onClick={() => setWorkflowId(workflow.id)}
              >
                {workflow.name}
              </button>
              <div className="mt-2 flex items-center justify-between gap-2">
                <Badge variant={workflow.active ? 'default' : 'outline'}>
                  {workflow.active
                    ? translate('agentStudio.n8nWorkflow.active', 'Active')
                    : translate('agentStudio.n8nWorkflow.inactive', 'Inactive')}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void navigate(`/workflow/${encodeURIComponent(workflow.id)}`)}
                >
                  {translate('agentStudio.n8nWorkflow.editor', 'Open editor')}
                </Button>
              </div>
              {api.templateMigrations && feed.status?.settings ? (
                <Button variant="ghost" size="sm" onClick={() => setMigrationId(workflow.id)}>
                  {n8nTemplateMigrationCopy('title')}
                </Button>
              ) : null}
            </div>
          ))}
          {!feed.busy && !feed.workflows.data.length ? (
            <p className="text-sm text-muted-foreground">
              {translate('agentStudio.n8nWorkflow.empty', 'No matching workflows.')}
            </p>
          ) : null}
          {feed.workflows.nextCursor ? (
            <Button
              variant="outline"
              disabled={feed.busy}
              onClick={() => void feed.loadMore('workflows')}
            >
              {translate('agentStudio.n8nWorkflow.moreWorkflows', 'Load more workflows')}
            </Button>
          ) : null}
        </aside>
        <section className="scrollbar-sleek space-y-3 overflow-y-auto p-4">
          <h3 className="text-sm font-semibold">
            {translate('agentStudio.n8nWorkflow.executions', 'Execution history')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.n8nWorkflow.editorNotice',
              'Edit and manually run workflows in the original n8n editor. Execution state is read from n8n.'
            )}
          </p>
          {feed.executions.data.map((run) => (
            <article
              key={run.id}
              className="space-y-2 rounded-md border p-3"
              data-n8n-execution-id={run.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  #{run.id} · {run.mode}
                </span>
                <Badge variant="outline">{run.status}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {run.startedAt ? new Date(run.startedAt).toLocaleString() : '—'}
              </p>
              {run.retryOf ? (
                <p className="text-xs text-muted-foreground">
                  {translate('agentStudio.n8nWorkflow.retryOf', 'Retry of execution')} #
                  {run.retryOf}
                </p>
              ) : null}
              <N8nExecutionControlButton
                settings={feed.status?.settings}
                supported={Boolean(api.executions)}
                run={run}
                onSelect={setControlledRun}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void navigate(
                    `/workflow/${encodeURIComponent(run.workflowId)}/executions/${encodeURIComponent(run.id)}`
                  )
                }
              >
                {translate('agentStudio.n8nWorkflow.executionDetails', 'Open execution details')}
              </Button>
            </article>
          ))}
          {!feed.busy && !feed.executions.data.length ? (
            <p className="text-sm text-muted-foreground">
              {translate('agentStudio.n8nWorkflow.emptyExecutions', 'No executions yet.')}
            </p>
          ) : null}
          {feed.runningCursor && (
            <Button
              variant="outline"
              disabled={feed.busy}
              onClick={() => void feed.loadMore('running')}
            >
              {translate('agentStudio.n8nControls.moreRunning', 'Load more running executions')}
            </Button>
          )}
          {feed.executions.nextCursor ? (
            <Button
              variant="outline"
              disabled={feed.busy}
              onClick={() => void feed.loadMore('executions')}
            >
              {translate('agentStudio.n8nWorkflow.moreExecutions', 'Load more executions')}
            </Button>
          ) : null}
        </section>
      </div>
      {controlledRun && controlApi && (
        <N8nExecutionControlsDialog
          key={`${controlledRun.connectionId}:${controlledRun.run.id}`}
          api={controlApi}
          run={controlledRun.run}
          initiallyOpen
          onClosed={() => setControlledRun(null)}
          onChanged={() => void feed.refresh()}
          reviewOriginal={(run) =>
            void openScopedN8nExecution(api, controlledRun, run, openEditor).then((opened) =>
              setNavigationFailed(!opened)
            )
          }
        />
      )}
      {migrationId && feed.status?.settings ? (
        <N8nTemplateMigrationDialog
          key={`${feed.status.settings.connectionId}:${migrationId}`}
          api={api.templateMigrations}
          connectionId={feed.status.settings.connectionId}
          workflowId={migrationId}
          onSaved={() => void feed.refresh()}
          onClose={() => setMigrationId(null)}
          onOpenEditor={() => {
            const baseUrl = feed.status?.settings?.baseUrl
            if (baseUrl) {
              void openEditor(`${baseUrl}/workflow/${encodeURIComponent(migrationId)}`)
            }
          }}
        />
      ) : null}
      {importing ? (
        <N8nWorkflowImportDialog
          api={api}
          open={importing}
          onOpenChange={setImporting}
          onImported={(saved) => {
            setName('')
            setSearch('')
            setWorkflowId(saved.id)
            void feed.refresh()
          }}
        />
      ) : null}
    </section>
  )
}
