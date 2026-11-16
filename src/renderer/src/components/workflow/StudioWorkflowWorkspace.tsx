import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { MethodLibraryHeading, MethodLibraryTabList } from './MethodLibraryNavigation'
import { translate } from '@/i18n/i18n'
import type { StudioWorkflowDraftWrite } from '../../../../shared/agent-studio/studio-workflow-authoring'
import type {
  WorkflowDefinitionV2Record,
  WorkflowDefinitionV2Summary
} from '../../../../shared/agent-studio/workflow-v2-types'
import { useManagedAgentDirectoryRegistry } from '../sessions/use-managed-agent-directory-registry'
import { useManagedAgentDirectoryGovernance } from '../sessions/use-managed-agent-directory-governance'
import { WorkflowLegacyHistoryPanel } from './WorkflowLegacyHistoryPanel'
import { WorkflowStepEditor } from './WorkflowStepEditor'
import {
  WorkflowTemplateTicketDialog,
  type WorkflowTemplateSelection
} from './WorkflowTemplateTicketDialog'
import { useAppStore } from '@/store'
import {
  appendWorkflowStep,
  emptyWorkflowDraft,
  workflowDraftFromRecord
} from '../../../../shared/agent-studio/studio-workflow-step-draft'

type View = 'runs' | 'templates' | 'edit'
export function StudioWorkflowWorkspace(): React.JSX.Element {
  const [view, setView] = useState<View>('runs')
  const [definitions, setDefinitions] = useState<WorkflowDefinitionV2Summary[]>([])
  const [record, setRecord] = useState<WorkflowDefinitionV2Record | null>(null)
  const [draft, setDraft] = useState<StudioWorkflowDraftWrite | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [launchTemplate, setLaunchTemplate] = useState<WorkflowTemplateSelection | null>(null)
  const launchDrafts = useAppStore((state) => state.workflowTicketLaunchDrafts)
  const selection = useRef(0)
  const { managedInstances, registryError } = useManagedAgentDirectoryRegistry({
    enabled: view === 'edit'
  })
  const directory = useManagedAgentDirectoryGovernance({
    enabled: view === 'edit' || launchTemplate !== null
  })
  const fail = (value: unknown) => setError(value instanceof Error ? value.message : String(value))
  useEffect(() => {
    let active = true
    void window.api.workflow
      .listV2()
      .then((values) => {
        if (active) {
          setDefinitions(values)
        }
      })
      .catch((value) => {
        if (active) {
          fail(value)
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
      selection.current += 1
    }
  }, [])
  const applyRecord = (value: WorkflowDefinitionV2Record) => {
    setRecord(value)
    setDraft(workflowDraftFromRecord(value))
    setView('edit')
  }
  const perform = async (action: () => Promise<WorkflowDefinitionV2Record | null>) => {
    const generation = ++selection.current
    setBusy(true)
    setError(null)
    try {
      const value = await action()
      if (selection.current !== generation) {
        return
      }
      if (!value) {
        throw new Error(
          translate('agentStudio.methodLibrary.missing', 'This method is no longer available.')
        )
      }
      applyRecord(value)
      const values = await window.api.workflow.listV2()
      if (selection.current === generation) {
        setDefinitions(values)
      }
    } catch (value) {
      if (selection.current === generation) {
        fail(value)
      }
    } finally {
      if (selection.current === generation) {
        setBusy(false)
      }
    }
  }
  const save = window.api.workflow.saveDraftV2
  const publish = window.api.workflow.publishV2
  const copy = window.api.workflow.createFromTemplateV2
  return (
    <main className="flex h-full min-h-0 flex-col" data-testid="studio-method-library">
      <MethodLibraryHeading />
      <Tabs
        value={view}
        onValueChange={(value) => {
          if (value === 'runs' || value === 'templates' || value === 'edit') {
            setView(value)
          }
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <MethodLibraryTabList />
        {error ? (
          <p role="alert" className="px-6 py-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <TabsContent value="runs" className="min-h-0 flex-1">
          <WorkflowLegacyHistoryPanel presentation="timeline" />
        </TabsContent>
        <TabsContent
          value="templates"
          className="scrollbar-sleek min-h-0 flex-1 space-y-4 overflow-y-auto p-6"
        >
          <div className="flex gap-3">
            <Input
              aria-label={translate('agentStudio.methodLibrary.search', 'Search methods')}
              placeholder={translate('agentStudio.methodLibrary.search', 'Search methods')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button
              disabled={busy || !save}
              onClick={() => {
                selection.current += 1
                setRecord(null)
                setDraft(emptyWorkflowDraft())
                setError(null)
                setView('edit')
              }}
            >
              {translate('agentStudio.methodLibrary.new', 'New method')}
            </Button>
          </div>
          {launchDrafts.length ? (
            <section className="space-y-2 rounded border p-3">
              <h2 className="text-sm font-medium">
                {translate('agentStudio.workflowLaunch.existing', 'Continue an existing attempt')}
              </h2>
              {launchDrafts.map((attempt) => (
                <Button
                  key={attempt.request.requestId}
                  variant="outline"
                  className="h-auto w-full justify-start whitespace-normal text-left"
                  onClick={() =>
                    setLaunchTemplate({
                      workflowId: attempt.request.workflowId,
                      version: attempt.request.version
                    })
                  }
                >
                  {attempt.request.title} · {attempt.request.unitId} ·{' '}
                  {attempt.request.projectId ?? '—'} · {attempt.request.requestId}
                </Button>
              ))}
            </section>
          ) : null}
          {loading ? (
            <p role="status">
              {translate('agentStudio.methodLibrary.loading', 'Loading methods…')}
            </p>
          ) : definitions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {translate(
                'agentStudio.methodLibrary.empty',
                'No methods yet. Create a draft or connect an n8n workflow from the navigation.'
              )}
            </p>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {definitions
              .filter((value) =>
                value.title.toLocaleLowerCase().includes(query.toLocaleLowerCase())
              )
              .map((value) => (
                <article key={value.workflowId} className="space-y-3 rounded-lg border bg-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-medium">{value.title}</h2>
                    <Badge variant="secondary">
                      {value.draftVersion
                        ? translate('agentStudio.methodLibrary.draft', 'Draft')
                        : translate('agentStudio.methodLibrary.published', 'Published')}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {new Date(value.updatedAt).toLocaleString()}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {value.latestPublishedVersion ? (
                      <Button
                        disabled={
                          busy ||
                          !window.api.workflow.createTicketV2 ||
                          !window.api.workflow.previewStartV2 ||
                          !window.api.workflow.startV2 ||
                          !window.api.workflow.getTicketV2
                        }
                        onClick={() => {
                          const version = value.latestPublishedVersion
                          if (version) {
                            setLaunchTemplate({ workflowId: value.workflowId, version })
                          }
                        }}
                      >
                        {translate(
                          'agentStudio.workflowLaunch.use',
                          'Use this template for a work order'
                        )}
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void perform(() =>
                          window.api.workflow.getV2({ workflowId: value.workflowId })
                        )
                      }
                    >
                      {value.draftVersion
                        ? translate('agentStudio.methodLibrary.editDraft', 'Edit draft')
                        : translate('agentStudio.methodLibrary.newVersion', 'Edit new version')}
                    </Button>
                    {value.latestPublishedVersion ? (
                      <Button
                        variant="outline"
                        disabled={busy || !copy}
                        onClick={() => {
                          const version = value.latestPublishedVersion
                          if (copy && version) {
                            void perform(() => copy({ workflowId: value.workflowId, version }))
                          }
                        }}
                      >
                        {translate('agentStudio.methodLibrary.copy', 'Copy template')}
                      </Button>
                    ) : null}
                  </div>
                </article>
              ))}
          </div>
        </TabsContent>
        <TabsContent value="edit" className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-6">
          {!draft ? (
            <p className="text-sm text-muted-foreground">
              {translate(
                'agentStudio.methodLibrary.choose',
                'Choose a method from Templates or create a new one.'
              )}
            </p>
          ) : (
            <div className="max-w-3xl space-y-4">
              <Label htmlFor="method-title">
                {translate('agentStudio.methodLibrary.name', 'Method name')}
              </Label>
              <Input
                id="method-title"
                value={draft.title}
                disabled={busy}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
              {registryError ? (
                <p role="alert" className="text-sm text-destructive">
                  {registryError}
                </p>
              ) : null}
              <WorkflowStepEditor
                nodes={draft.nodes}
                agents={managedInstances}
                directory={directory.snapshot}
                disabled={busy}
                onChange={(nodes) => setDraft({ ...draft, nodes })}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const next = appendWorkflowStep(
                      draft,
                      `step-${crypto.randomUUID()}`,
                      'agent_task'
                    )
                    if (next) {
                      setDraft(next)
                    } else {
                      setError(
                        translate(
                          'agentStudio.methodLibrary.complex',
                          'This method’s connections cannot be edited in the step list. Existing steps can still be edited.'
                        )
                      )
                    }
                  }}
                >
                  {translate('agentStudio.methodLibrary.addStep', 'Add step')}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const next = appendWorkflowStep(
                      draft,
                      `approval-${crypto.randomUUID()}`,
                      'approval'
                    )
                    if (next) {
                      setDraft(next)
                    } else {
                      setError(
                        translate(
                          'agentStudio.methodLibrary.complex',
                          'This method’s connections cannot be edited in the step list. Existing steps can still be edited.'
                        )
                      )
                    }
                  }}
                >
                  {translate('agentStudio.methodLibrary.addApproval', 'Add approval')}
                </Button>
                <Button
                  disabled={busy || !save || !draft.title.trim()}
                  onClick={() => {
                    if (save) {
                      void perform(() => save(draft))
                    }
                  }}
                >
                  {translate('agentStudio.methodLibrary.save', 'Save draft')}
                </Button>
                <Button
                  variant="outline"
                  disabled={
                    busy ||
                    !publish ||
                    record?.definition.lifecycle !== 'draft' ||
                    !draft.workflowId ||
                    draft.title !== record.definition.title ||
                    draft.nodes !== record.definition.nodes
                  }
                  onClick={() => {
                    const workflowId = draft.workflowId
                    const expectedVersion = draft.expectedVersion
                    if (publish && workflowId && expectedVersion) {
                      void perform(() => publish({ workflowId, expectedVersion }))
                    }
                  }}
                >
                  {translate('agentStudio.methodLibrary.publish', 'Publish version')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {translate(
                  'agentStudio.methodLibrary.publishHint',
                  'Save your changes before publishing. Published versions remain unchanged; copying creates a draft.'
                )}
              </p>
            </div>
          )}
        </TabsContent>
      </Tabs>
      <WorkflowTemplateTicketDialog
        template={launchTemplate}
        directory={directory.snapshot}
        directoryError={directory.error}
        onClose={() => setLaunchTemplate(null)}
        onViewRun={(id) => {
          setLaunchTemplate(null)
          setView('runs')
          useAppStore.getState().openWorkflowPage(id)
        }}
      />
    </main>
  )
}
