import { installChineseDisplay } from './chinese-display.js'
import { EaselWorkbenchViewSchema } from '../../../../../src/shared/media/easel-workbench-view.ts'
import { refreshProductionResults } from './production-results.js'
import './image-panel.js'
import './production-panel.js'
import { refreshProfiles } from './profile-panel.js'
import { refreshAssets } from './asset-panel.js'
import './outputs-panel.js'
import './breakdown-panel.js'
import { refreshTemplates } from './template-panel.js'
import { refreshSkills } from './skill-panel.js'
import { refreshServices } from './service-panel.js'
import { refreshAccounts } from './account-panel.js'
import { refreshMigrations } from './migration-panel.js'
import { refreshPlanning, refreshChecks } from './planning-panel.js'
import { refreshTrends } from './trends-panel.js'
import { refreshRss } from './rss-panel.js'
import { refreshNews } from './news-panel.js'
import { refreshPublication } from './publication-panel.js'
import { refreshDashboard } from './dashboard-panel.js'
import { refreshWorkflows } from './workflow-panel.js'
import { refreshConversation } from './conversation-panel.js'
import { runAction } from './panel-bridge.js'

const tabs = {
  dashboard: ['dashboard', refreshDashboard],
  profiles: ['profile', refreshProfiles],
  assets: ['asset', refreshAssets],
  templates: ['template', refreshTemplates],
  workflows: ['workflow', refreshWorkflows],
  skills: ['skill', refreshSkills],
  services: ['service', refreshServices],
  accounts: ['account', refreshAccounts],
  conversation: ['conversation', refreshConversation],
  migrations: ['migration', refreshMigrations],
  planning: [
    'planning',
    async () => {
      await refreshPlanning()
      await refreshChecks()
    }
  ],
  trends: ['trends', refreshTrends],
  rss: ['rss', refreshRss],
  news: ['news', refreshNews],
  publication: ['publication', refreshPublication]
}
async function selectTab(tab) {
  for (const other of document.querySelectorAll('[data-tab]')) {
    other.setAttribute('aria-selected', String(other.dataset.tab === tab))
  }
  for (const name of [
    'dashboard',
    'images',
    'profiles',
    'assets',
    'templates',
    'workflows',
    'skills',
    'services',
    'accounts',
    'conversation',
    'migrations',
    'planning',
    'breakdown',
    'trends',
    'rss',
    'news',
    'production',
    'publication'
  ]) {
    document.getElementById(`${name}-panel`).hidden = name !== tab
  }
  if (tab === 'production') {
    await refreshProductionResults()
  }
  if (tabs[tab]) {
    const [prefix, refresh] = tabs[tab]
    await runAction(`${prefix}-refresh`, `${prefix}-status`, () => refresh())
  }
}
for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => {
    void selectTab(button.dataset.tab)
  })
}

let hostViewRevision = 0
window.addEventListener('message', async (event) => {
  if (event.source !== window.parent) {
    return
  }
  const parsed = EaselWorkbenchViewSchema.safeParse(event.data)
  if (!parsed.success) {
    return
  }
  const revision = ++hostViewRevision
  document.documentElement.dataset.studioEasel = 'true'
  await selectTab(parsed.data.section)
  if (revision !== hostViewRevision || !parsed.data.skillId || parsed.data.section !== 'skills') {
    return
  }
  const select = document.getElementById('skill-list')
  if (select && Array.from(select.options).some((option) => option.value === parsed.data.skillId)) {
    select.value = parsed.data.skillId
    select.dispatchEvent(new Event('change'))
  }
})

installChineseDisplay()
