import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { ensurePluginPanelsLoaded, usePluginPanelsStore } from '@/store/plugin-panels'
import { translate } from '@/i18n/i18n'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { normalizeRuntimePathForComparison } from '../../../../shared/cross-platform-path'
import { Button } from '../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useManagedAgentDirectoryRegistry } from '../sessions/use-managed-agent-directory-registry'
import { openManagedAgent } from '../sessions/managed-agent-open'
import { AGENT_SESSION_SYSTEM_LABELS } from '../sessions/agent-session-systems'
import { collectWorkshops } from './workshop-catalogue'
import { EaselCapabilityMenu, type EaselCapabilityChoice } from './EaselCapabilityMenu'
import { EaselCapabilityPanel } from './EaselCapabilityPanel'
import { useEaselPreparedTask } from './use-easel-prepared-task'
import { WorkshopWorkflowTask } from './WorkshopWorkflowTask'
import { WorkshopReviewTask } from './WorkshopReviewTask'
import { EaselWorksList } from './EaselWorksList'
import { MediaWorkshopActivation } from './MediaWorkshopActivation'
import { EaselResizeHandle } from './EaselResizeHandle'
import { useEaselWorkbenchLayout } from './easel-workbench-layout'

const MEDIA_LEAD_ROLE = 'studio-workshop:ai-media-operations:v1:lead'

const AgentChatSurface = lazy(() =>
  import('../project-extensions/AgentChatSurface').then((module) => ({
    default: module.AgentChatSurface
  }))
)

export default function StudioEaselWorkbench(): React.JSX.Element {
  const registry = useManagedAgentDirectoryRegistry()
  const layout = useEaselWorkbenchLayout()
  const plugins = usePluginPanelsStore((state) => state.plugins)
  const workshops = useMemo(() => collectWorkshops(plugins), [plugins])
  const workshop = workshops.find((entry) => entry.id === 'easel' && entry.pluginName === 'Easel')
  const session = useAppStore((state) => state.agentChatSession)
  const tabId = useAppStore((state) => state.agentChatTabId)
  const tabsByWorktree = useAppStore((state) => state.tabsByWorktree)
  const currentTab =
    session ??
    Object.values(tabsByWorktree)
      .flat()
      .find((tab) => tab.id === tabId)
  const activeWorkspaceId = useAppStore((state) => state.activeWorktreeId)
  const workspaceId = currentTab?.forceHostRuntime
    ? FLOATING_TERMINAL_WORKTREE_ID
    : (currentTab?.worktreeId ?? activeWorkspaceId ?? FLOATING_TERMINAL_WORKTREE_ID)
  const openWorkspace = useAppStore((state) => state.openWorkspaceView)
  const openProjectExtension = useAppStore((state) => state.openProjectExtension)
  const setDirectoryView = useAppStore((state) => state.setAgentDirectoryView)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [choice, setChoice] = useState<EaselCapabilityChoice | null>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const currentAgent = registry.managedInstances.find(
    (agent) =>
      currentTab?.managedAgentId === agent.id ||
      (Boolean(agent.nativeGroupKey) &&
        Boolean(agent.providerSession?.id) &&
        currentTab?.launchAgent === agent.system &&
        currentTab?.initialProviderSession?.id === agent.providerSession?.id)
  )
  const selectedAgent = selectedId
    ? registry.managedInstances.find((agent) => agent.id === selectedId)
    : currentAgent
  const executionAgent = selectedAgent?.id === currentAgent?.id ? currentAgent : null
  const { scope, preparedTask, handleActionResult } = useEaselPreparedTask(
    workshop?.key,
    workspaceId,
    openWorkspace,
    choice?.id
  )
  const prepared = preparedTask?.scope === scope ? preparedTask : null
  const workspaceMismatch = Boolean(
    prepared?.workspacePath &&
    selectedAgent &&
    (!selectedAgent.workspacePath ||
      normalizeRuntimePathForComparison(selectedAgent.workspacePath) !==
        normalizeRuntimePathForComparison(prepared.workspacePath))
  )
  const executionWorkspace =
    workspaceId === FLOATING_TERMINAL_WORKTREE_ID ? undefined : `id:${workspaceId}`
  useEffect(() => {
    ensurePluginPanelsLoaded()
  }, [])
  // The business line opens on its lead's conversation unless the operator already chose one.
  const [leadOpened, setLeadOpened] = useState(false)
  useEffect(() => {
    if (leadOpened || session || tabId || registry.registryLoading) {
      return
    }
    setLeadOpened(true)
    void window.api.managedAgents
      .getDirectory()
      .then((directory) => {
        const leadId = directory.profiles?.find((profile) =>
          profile.assignments.some((row) => row.roleIds.includes(MEDIA_LEAD_ROLE))
        )?.agentId
        const lead = registry.managedInstances.find((agent) => agent.id === leadId)
        if (lead) {
          setSelectedId(lead.id)
          return openManagedAgent(lead, 'studio-easel')
        }
        return undefined
      })
      .catch(() => undefined)
  }, [leadOpened, session, tabId, registry.registryLoading, registry.managedInstances])
  async function openConversation(): Promise<void> {
    if (!selectedAgent) {
      return
    }
    setOpening(true)
    setError(null)
    try {
      await openManagedAgent(selectedAgent, 'studio-easel')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setOpening(false)
    }
  }
  return (
    <div className="contents" data-studio-easel-workbench>
      <header className="col-span-3 row-start-1 flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <h1 className="mr-auto text-sm font-semibold">
          {translate('agentStudio.easel.title', 'AI 自媒体运营 · Easel')}
        </h1>
        <Select
          value={selectedAgent?.id ?? ''}
          onValueChange={setSelectedId}
          disabled={registry.registryLoading || opening}
        >
          <SelectTrigger
            className="w-52"
            aria-label={translate('agentStudio.easel.agent', '岗位 Agent')}
          >
            <SelectValue
              placeholder={translate('agentStudio.easel.chooseAgent', '选择岗位 Agent')}
            />
          </SelectTrigger>
          <SelectContent>
            {registry.managedInstances.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {AGENT_SESSION_SYSTEM_LABELS[agent.system]} · {agent.displayName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          disabled={!selectedAgent || opening}
          onClick={() => {
            void openConversation()
          }}
        >
          {translate('agentStudio.easel.openConversation', '打开会话')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDirectoryView('graph')
            openProjectExtension('agent-directory')
          }}
        >
          {translate('agentStudio.easel.manageOrganization', '管理组织')}
        </Button>
        <MediaWorkshopActivation />
        {error || registry.registryError ? (
          <p role="alert" className="basis-full text-sm text-destructive">
            {error ?? registry.registryError}
          </p>
        ) : null}
      </header>
      <EaselCapabilityMenu
        selected={choice?.id ?? null}
        disabled={!workshop?.available}
        onSelect={setChoice}
      />
      {session ? (
        <section
          className="col-start-2 row-start-2 flex min-h-0 min-w-0 flex-col"
          aria-label={translate('agentStudio.easel.conversation', '岗位原生会话')}
        >
          <Suspense
            fallback={
              <p className="p-4 text-sm text-muted-foreground">
                {translate('agentStudio.easel.loadingConversation', '正在读取会话…')}
              </p>
            }
          >
            <AgentChatSurface tab={session} />
          </Suspense>
        </section>
      ) : !tabId ? (
        <section
          className="col-start-2 row-start-2 flex min-h-0 min-w-0 flex-col items-center justify-center gap-3 p-6"
          aria-label={translate('agentStudio.easel.conversation', '岗位原生会话')}
        >
          <p className="text-sm text-muted-foreground">
            {translate(
              'agentStudio.easel.emptyConversation',
              '选择岗位 Agent 并打开会话；已有的原生会话会在这里继续。'
            )}
          </p>
        </section>
      ) : null}
      {choice && workshop?.available ? (
        <section
          className="relative col-start-2 row-start-3 flex min-h-0 min-w-0 flex-col border-t"
          style={{ height: layout.params }}
          aria-label={translate('agentStudio.easel.parameters', '能力参数')}
        >
          <EaselResizeHandle
            pane="params"
            axis="y"
            sign={-1}
            className="absolute inset-x-0 -top-0.5"
          />
          <header className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1">
            <h2 className="text-xs font-medium">{choice.title}</h2>
            <Button size="sm" variant="ghost" onClick={() => setChoice(null)}>
              {translate('agentStudio.easel.closeParameters', '收起参数')}
            </Button>
          </header>
          <WorkshopWorkflowTask
            workshopKey={workshop.key}
            workspaceId={workspaceId}
            prompt={prepared?.prompt ?? null}
            sourcePipeline={prepared?.sourcePipeline}
            agent={workspaceMismatch ? null : (executionAgent ?? null)}
            destination="studio-easel"
          />
          {workspaceMismatch ? (
            <p role="alert" className="px-3 py-2 text-xs text-destructive">
              {translate(
                'agentStudio.factory.agentWorkspaceMismatch',
                '请选择工作流所在工作区的 Agent。'
              )}
            </p>
          ) : null}
          {prepared?.reviewDraft && executionAgent && !workspaceMismatch ? (
            <WorkshopReviewTask
              draft={{ ...prepared.reviewDraft, executorAgentId: executionAgent.id }}
            />
          ) : null}
          <EaselCapabilityPanel
            key={`${workshop.tabKey}:${workspaceId}`}
            tabKey={workshop.tabKey}
            section={choice.section}
            skillId={choice.skillId}
            executionWorkspace={executionWorkspace}
            onActionResult={handleActionResult}
          />
        </section>
      ) : null}
      <section
        className="col-start-3 row-start-2 row-span-2 flex min-h-0 min-w-0 flex-col border-l"
        aria-label={translate('agentStudio.easel.library', '作品库')}
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
          <h2 className="text-xs font-medium">
            {translate('agentStudio.easel.library', '作品库')}
          </h2>
          <Button size="sm" variant="ghost" onClick={() => openProjectExtension('studio-files')}>
            {translate('agentStudio.navigation.files', '文件')}
          </Button>
        </header>
        <EaselWorksList tab={currentTab} />
      </section>
      <EaselResizeHandle
        pane="menu"
        axis="x"
        sign={1}
        className="col-start-2 row-span-2 row-start-2 justify-self-start"
      />
      <EaselResizeHandle
        pane="library"
        axis="x"
        sign={-1}
        className="col-start-3 row-span-2 row-start-2 justify-self-start"
      />
    </div>
  )
}
