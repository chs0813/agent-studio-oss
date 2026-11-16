import type { SkillsPageView } from '../skills/skills-page-view'
import { lazy, Suspense, useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { StudioMcpPanel } from './StudioMcpPanel'
const SkillsPage = lazy(() => import('../skills/SkillsPage'))
const ShareSkillsSettingsPane = lazy(() =>
  import('../settings/ShareSkillsSettingsPane').then((module) => ({
    default: module.ShareSkillsSettingsPane
  }))
)
const McpConfigSection = lazy(() =>
  import('../settings/McpConfigSection').then((module) => ({ default: module.McpConfigSection }))
)

export function StudioToolsPage(): React.JSX.Element {
  const [tab, setTab] = useState('mcp')
  const [repoId, setRepoId] = useState('')
  const [skillsView, setSkillsView] = useState<SkillsPageView>('skills')
  const repos = useAppStore((state) => state.repos)
  const repo = repos.find((item) => item.id === repoId)
  return (
    <main data-studio-page="studio-tools" className="space-y-5 p-5">
      <header>
        <h1 className="text-xl font-semibold">
          {translate('agentStudio.dataPages.tools.title', 'Skills and MCP')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {translate(
            'agentStudio.dataPages.tools.description',
            'Reuse native skills and tool configurations. Register once, then distribute references to selected Agents.'
          )}
        </p>
      </header>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex h-auto flex-wrap justify-start">
          <TabsTrigger value="mcp">
            {translate('agentStudio.dataPages.tools.mcp', 'MCP registration and distribution')}
          </TabsTrigger>
          <TabsTrigger value="skills">
            {translate('agentStudio.dataPages.tools.skills', 'Skills')}
          </TabsTrigger>
          <TabsTrigger value="share">
            {translate('agentStudio.dataPages.tools.share', 'Share Skills')}
          </TabsTrigger>
          <TabsTrigger value="repository">
            {translate('agentStudio.dataPages.tools.repository', 'Repository overrides')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="mcp">
          <StudioMcpPanel />
        </TabsContent>
        <Suspense
          fallback={
            <p role="status">{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p>
          }
        >
          <TabsContent value="skills">
            <div className="flex h-[65vh] flex-col overflow-hidden rounded-lg border">
              <SkillsPage key={skillsView} initialView={skillsView} onClose={() => setTab('mcp')} />
            </div>
          </TabsContent>
          <TabsContent value="share">
            <ShareSkillsSettingsPane
              onOpenSkills={() => {
                setSkillsView('skills')
                setTab('skills')
              }}
              onOpenSharedLinks={() => {
                setSkillsView('shared')
                setTab('skills')
              }}
            />
          </TabsContent>
          <TabsContent value="repository" className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {translate(
                'agentStudio.dataPages.tools.repositoryHint',
                'Repository and worktree configuration is an override owned by the original MCP configuration manager.'
              )}
            </p>
            <label className="block text-sm">
              {translate('agentStudio.dataPages.tools.repository', 'Repository overrides')}
              <select
                value={repoId}
                className="mt-1 w-full rounded-md border bg-background p-2"
                onChange={(e) => setRepoId(e.target.value)}
              >
                <option value="">
                  {translate('agentStudio.dataPages.tools.chooseRepository', 'Choose a repository')}
                </option>
                {repos.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.displayName}
                  </option>
                ))}
              </select>
            </label>
            {repo ? <McpConfigSection key={repo.id} repo={repo} /> : null}
          </TabsContent>
        </Suspense>
      </Tabs>
    </main>
  )
}
