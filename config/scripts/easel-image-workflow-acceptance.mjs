import {
  scenarios,
  comparisonTaskInput,
  cardsTaskInput,
  imageEnhanceTaskInput,
  dataReportTaskInput,
  textTaskInput,
  documentTaskInput,
  mindmapTaskInput,
  infographicTaskInput
} from './easel-workflow-scenarios.mjs'
import { assertEaselN8nPageApi, createEaselN8nPageConsumer } from './easel-n8n-page-consumer.mjs'
import { resolveEaselWorkflowConsumer } from './easel-workflow-consumer-selection.mjs'
import { prepareNewsTaskFromWorkshop } from './easel-news-task-entry.mjs'
import { prepareRssTaskFromWorkshop } from './easel-rss-task-entry.mjs'
import { prepareTrendsTaskFromWorkshop } from './easel-trends-task-entry.mjs'
import { preparePlanningTaskFromWorkshop } from './easel-planning-task-entry.mjs'
import { prepareSkillTaskFromWorkshop } from './easel-skill-task-entry.mjs'
import { openRoleAgentFromWorkshop } from './easel-workshop-role-entry.mjs'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import {
  hash,
  assertHidden,
  poll,
  closeEaselWorkflowAcceptance
} from './easel-image-workflow-helpers.mjs'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { getOrcaElectronLaunchArgs } from '../../tests/e2e/helpers/electron-launch-args.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { getE2ECompletedOnboardingProfile } from '../../tests/e2e/helpers/e2e-completed-onboarding-profile.ts'
import { prepareRoleTemplateSubscriptionFixture } from './managed-agent-role-template-live-acceptance.mjs'

const workflowConsumer = resolveEaselWorkflowConsumer(process.env.ORCA_EASEL_WORKFLOW_ENGINE)
const scenario = scenarios[process.env.ORCA_EASEL_WORKFLOW_SCENARIO || 'image']
if (!scenario) {
  throw new Error('Unknown Easel Workflow acceptance scenario')
}

// Reuse a dedicated test identity; isolate its data and create its session through Studio UI.
const sourceProfile = process.env.ORCA_EASEL_TEST_AGENT_PROFILE
if (!sourceProfile?.startsWith('/tmp/agent-studio-')) {
  throw new Error('Require ORCA_EASEL_TEST_AGENT_PROFILE from an existing isolated test pool')
}
const sourceProfileSha256 = hash(readFileSync(sourceProfile))
const existing = JSON.parse(readFileSync(sourceProfile, 'utf8')).managedAgentInstances.find(
  (agent) => agent.id === 'installed-codex-ui-seed' && agent.system === 'codex'
)
if (!existing) {
  throw new Error('Existing dedicated Codex test Agent unavailable')
}
// Keep the runtime's Unix socket under the macOS pathname limit in the isolated fixture.
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-'))
const workspace = join(directory, 'workspace')
const userDataDir = join(directory, 'user-data')
mkdirSync(workspace)
mkdirSync(userDataDir)
assert.equal((await runProcess({ program: 'git', args: ['init', workspace] })).code, 0)
copyFileSync(resolve('tests/fixtures/easel/image-input.png'), join(workspace, 'input.png'))
const originalSha256 = hash(readFileSync(join(workspace, 'input.png')))
await scenario.prepare(workspace)
const profile = getE2ECompletedOnboardingProfile()
writeFileSync(
  join(userDataDir, 'orca-data.json'),
  JSON.stringify({
    ...profile,
    settings: { ...profile.settings, uiLanguage: 'en', nativeChatEnabled: true },
    managedAgentInstances: [
      {
        ...existing,
        workspacePath: workspace,
        tabId: null,
        providerSession: undefined,
        providerSessionLifecycle: undefined
      }
    ]
  })
)
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: { ORCA_USER_DATA_PATH: userDataDir },
  extraEnv: { ORCA_BACKGROUND_LAUNCH: '1', ORCA_E2E_HEADLESS: '1' },
  userDataDir
})
const subscription = prepareRoleTemplateSubscriptionFixture(isolation.isolatedHome)
const configPath = join(isolation.isolatedHome, '.codex', 'config.toml')
const testModel = process.env.ORCA_EASEL_TEST_CODEX_MODEL
assert.ok(!testModel || /^[A-Za-z0-9._-]+$/.test(testModel), 'Invalid isolated test model')
const isolatedConfig = readFileSync(configPath, 'utf8')
writeFileSync(
  configPath,
  (testModel
    ? isolatedConfig.replace(/^model\s*=.*$/m, `model = "${testModel}"`)
    : isolatedConfig
  ).replace('sandbox_mode = "read-only"', 'sandbox_mode = "workspace-write"'),
  { mode: 0o600 }
)
let app
let runId
let page
let phase = 'launch'
let n8nConsumer
let recoveredExistingLaunch = false
try {
  app = await _electron.launch({
    ...(process.env.ELECTRON_EXEC_PATH ? { executablePath: process.env.ELECTRON_EXEC_PATH } : {}),
    args: [
      `--user-data-dir=${directory}`,
      ...getOrcaElectronLaunchArgs(resolve('out/main/index.js'), false)
    ],
    env: { ...isolation.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined },
    timeout: 30_000
  })
  app
    .process()
    .on('exit', (code, signal) =>
      console.log(JSON.stringify({ status: 'electron-exit', code, signal }))
    )
  page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.__store && window.api))
  phase = 'n8n-consumer-capability'
  await assertEaselN8nPageApi(page)
  await assertHidden(app)
  await page.waitForFunction(() => window.__store.getState().workspaceSessionReady === true)
  phase = 'workspace'
  const repoId = await page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error(result.error)
    }
    return result.repo.id
  }, workspace)
  await poll(
    () =>
      page.evaluate(async (id) => {
        const state = window.__store.getState()
        await state.fetchRepos()
        await state.fetchWorktrees(id)
        return state.allWorktrees().some((entry) => entry.repoId === id)
      }, repoId),
    30_000
  )
  await page.evaluate(
    async ({ repoId, agentId, workspace }) => {
      const state = window.__store.getState()
      const worktree = state.allWorktrees().find((entry) => entry.repoId === repoId)
      if (!worktree) {
        throw new Error('Isolated worktree missing')
      }
      state.setActiveWorktree(worktree.id)
      await window.api.managedAgents.update({
        id: agentId,
        updates: { workspacePath: workspace }
      })
    },
    { repoId, agentId: existing.id, workspace }
  )
  if (process.env.ORCA_EASEL_ROLE_ENTRY === '1') {
    phase = 'workshop-role-entry'
    await openRoleAgentFromWorkshop(page, existing.id, directory)
  } else {
    await page.evaluate(() => {
      const state = window.__store.getState()
      state.setAgentChatSystem('codex')
      state.openProjectExtension('agent-chats')
    })
    await page.screenshot({ path: join(directory, 'agent-directory.png') })
    await page.locator('[data-agent-instance="managed:installed-codex-ui-seed"]').click()
  }
  const binding = await poll(
    () =>
      page.evaluate(async (agentId) => {
        const agent = (await window.api.managedAgents.list()).find((entry) => entry.id === agentId)
        const tabs = Object.values(window.__store.getState().tabsByWorktree).flat()
        const tab = tabs.find((entry) => entry.id === agent?.tabId)
        return agent?.providerSession?.id && tab?.viewMode === 'chat' ? { agent, tab } : null
      }, existing.id),
    60_000
  )
  assert.equal(binding.agent.createdAt, existing.createdAt)
  phase = 'skill-entry'
  console.log(JSON.stringify({ status: 'bound', tabId: binding.tab.id }))
  assert(binding.tab, 'Studio tab binding missing')
  assert.equal(binding.tab?.viewMode, 'chat')
  await scenario.beforeWorkflow?.(workspace, isolation.env, app)
  const skillEntry =
    process.env.ORCA_EASEL_SKILL_ENTRY === '1'
      ? await prepareSkillTaskFromWorkshop(
          page,
          existing.id,
          directory,
          repoId,
          scenario.skillEntryOptions
            ? scenario.skillEntryOptions
            : scenario.name === 'comparison'
              ? { name: 'comparison-card', input: comparisonTaskInput, reference: 'easel_cards' }
              : scenario.name === 'cards'
                ? { name: 'card-xiaohongshu', input: cardsTaskInput, reference: 'easel_cards' }
                : scenario.name === 'image-enhance'
                  ? {
                      name: 'image-enhance',
                      input: imageEnhanceTaskInput,
                      reference: 'easel_image_enhance'
                    }
                  : scenario.name === 'data-report'
                    ? {
                        name: 'data-report',
                        input: dataReportTaskInput,
                        reference: 'easel_data_report'
                      }
                    : scenario.name === 'text'
                      ? {
                          name: 'text-condenser',
                          input: textTaskInput,
                          reference: 'value.exitCode'
                        }
                      : scenario.name === 'documents'
                        ? {
                            name: 'doc-convert',
                            input: documentTaskInput,
                            reference: 'documents.convert'
                          }
                        : scenario.name === 'mindmap'
                          ? {
                              name: 'mindmap',
                              input: mindmapTaskInput,
                              reference: 'mindmap.render'
                            }
                          : scenario.name === 'infographic'
                            ? {
                                name: 'infographic',
                                input: infographicTaskInput,
                                reference: 'infographic.render'
                              }
                            : undefined
        )
      : null
  const now = new Date().toISOString()
  const planningEntry =
    process.env.ORCA_EASEL_PLANNING_ENTRY === '1'
      ? await preparePlanningTaskFromWorkshop(app, page, existing.id, directory, repoId, workspace)
      : null
  const workflowId = `easel-${scenario.name}-${Date.now()}`
  const trendsEntry =
    process.env.ORCA_EASEL_TRENDS_ENTRY === '1'
      ? await prepareTrendsTaskFromWorkshop(app, page, existing.id, directory, repoId, workspace)
      : null
  const rssEntry =
    process.env.ORCA_EASEL_RSS_ENTRY === '1'
      ? await prepareRssTaskFromWorkshop(app, page, existing.id, directory, repoId, workspace)
      : null
  const newsEntry =
    process.env.ORCA_EASEL_NEWS_ENTRY === '1'
      ? await prepareNewsTaskFromWorkshop(app, page, existing.id, directory, repoId, workspace)
      : null
  const prompt = scenario.prompt(workspace)
  const definition = {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'draft',
    title: `Easel shared ${scenario.name} module acceptance`,
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'image',
        type: 'agent_task',
        typeVersion: 1,
        title: `Execute ${scenario.name} via Easel`,
        config: {
          target: { mode: 'fixed_agent', agentId: existing.id },
          promptTemplate: prompt,
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: binding.agent.workspaceId
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-image',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'image', port: 'input' }
      },
      {
        id: 'image-end',
        source: { nodeId: 'image', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: now,
    updatedAt: now
  }
  let finalRun
  let artifactRefs
  phase = 'workflow-consumer'
  const launch = await createEaselN8nPageConsumer(page, definition)
  n8nConsumer = launch.consumer
  recoveredExistingLaunch = launch.recoveredExistingLaunch
  runId = launch.workflowRunId
  console.log(
    JSON.stringify({
      status: 'running',
      directory,
      runId,
      agentId: existing.id,
      workflowConsumer
    })
  )
  finalRun = await poll(async () => {
    const snapshot = await n8nConsumer.read()
    return ['succeeded', 'failed', 'unverifiable'].includes(snapshot.state) ? snapshot : null
  }, scenario.timeoutMs ?? 240_000)
  writeFileSync(join(directory, 'n8n-consumer.json'), JSON.stringify(finalRun, null, 2))
  assert.equal(
    finalRun.state,
    'succeeded',
    JSON.stringify({ launch: finalRun.launch, controls: finalRun.controls })
  )
  artifactRefs = finalRun.artifactRefs
  phase = 'artifact-verification'
  const scenarioEvidence = scenario.verify(workspace)
  scenario.verifyArtifactRefs?.(workspace, artifactRefs)
  assert.equal(hash(readFileSync(join(workspace, 'input.png'))), originalSha256)
  assert(artifactRefs?.some((ref) => ref.sha256 === `sha256:${scenarioEvidence.generatedSha256}`))
  for (const artifact of scenarioEvidence.artifacts ?? []) {
    assert(
      artifactRefs?.some(
        (ref) =>
          ref.sha256 === `sha256:${artifact.sha256}` &&
          (!artifact.mediaType || ref.mediaType === artifact.mediaType)
      ),
      `Missing real ArtifactRef: ${artifact.path}`
    )
  }
  await assertHidden(app)
  assert.equal(hash(readFileSync(sourceProfile)), sourceProfileSha256)
  await page.screenshot({ path: join(directory, 'workflow-completed.png') })
  const receipt = {
    trendsEntry,
    rssEntry,
    newsEntry,
    planningEntry,
    skillEntry,
    status: 'passed',
    directory,
    runId,
    executionAuthority: 'n8n_scoped_execution',
    agentId: existing.id,
    agentCreatedAt: existing.createdAt,
    tabId: binding.tab.id,
    providerSessionId: binding.agent.providerSession.id,
    originalSha256,
    scenario: scenario.name,
    agentEntry: process.env.ORCA_EASEL_ROLE_ENTRY === '1' ? 'easel-workshop' : 'agent-directory',
    ...scenarioEvidence,
    artifactRefs,
    workflowConsumer,
    recoveredExistingLaunch,
    n8nLaunch: finalRun.launch,
    sourceProfileUnchanged: true,
    windowsHidden: true
  }
  writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify({ status: 'passed', receipt: join(directory, 'receipt.json') }))
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(directory, 'failed.png') }).catch(() => {})
  }
  if (n8nConsumer) {
    await n8nConsumer.cancel().catch(() => {})
  }
  const plugins = page
    ? await page
        .evaluate(async () =>
          (await window.api.plugins.list()).map((entry) => ({
            pluginKey: entry.pluginKey,
            status: entry.status,
            error: entry.error,
            consentReady: Boolean(entry.consentFingerprint)
          }))
        )
        .catch(() => [])
    : []
  console.error(
    JSON.stringify({
      status: 'failed',
      directory,
      phase,
      plugins,
      error: error.message,
      stack: error.stack
    })
  )
  process.exitCode = 1
} finally {
  await closeEaselWorkflowAcceptance(app, userDataDir, subscription.cleanup)
}
