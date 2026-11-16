import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const data = process.env.ORCA_ACCEPTANCE_DATA_DIR
const workflowRunId = process.env.ORCA_ACCEPTANCE_WORKFLOW_RUN_ID
const consumerAgentId = process.env.ORCA_ACCEPTANCE_CONSUMER_ID
const port = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9670')
const app = process.env.ORCA_ACCEPTANCE_APP ?? '/Applications/Agent Studio.app'
if (!data?.startsWith('/tmp/agent-studio-') || !workflowRunId || !consumerAgentId) {
  throw new Error('Require isolated directory, workflow run ID, and Consumer Agent ID')
}

const child = spawn(
  `${app}/Contents/MacOS/Agent Studio`,
  [`--user-data-dir=${data}`, `--remote-debugging-port=${port}`, '--no-sandbox'],
  {
    env: {
      ...process.env,
      NODE_OPTIONS: undefined,
      ORCA_CODEX_HOME: undefined,
      ORCA_USER_DATA_PATH: join(data, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    },
    stdio: 'ignore'
  }
)

let browser
try {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      break
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1_000))
    }
  }
  if (!browser) {
    throw new Error('CDP unavailable')
  }
  const page = browser.contexts().flatMap((context) => context.pages())[0]
  if (!page) {
    throw new Error('renderer unavailable')
  }
  const run = await page.evaluate(async (id) => {
    const runs = await window.api.workflow.list()
    return runs.find((entry) => entry.workflowRunId === id) ?? null
  }, workflowRunId)
  const producer = run?.nodes.find((node) => node.nodeId === 'task-1')
  const approval = run?.nodes.find((node) => node.nodeId === 'approval-1')
  const consumer = run?.nodes.find((node) => node.nodeId === 'task-2')
  const artifact = producer?.artifactRefs?.[0]
  if (
    run?.status !== 'completed' ||
    run.executionAuthority !== 'native_orchestration' ||
    approval?.status !== 'completed' ||
    consumer?.status !== 'completed' ||
    !artifact?.sha256
  ) {
    throw new Error('persisted native workflow or its receipt is incomplete')
  }
  const content = readFileSync(fileURLToPath(artifact.uri))
  if (`sha256:${createHash('sha256').update(content).digest('hex')}` !== artifact.sha256) {
    throw new Error('persisted artifact file hash changed')
  }
  const agents = await page.evaluate(() => window.api.managedAgents.list())
  const consumerAgent = agents.find((agent) => agent.id === consumerAgentId)
  if (!consumerAgent?.providerSession?.id) {
    throw new Error('persisted Consumer session missing')
  }
  const history = await page.evaluate(
    (sessionId) => window.api.nativeChat.readSession('codex', sessionId, 100),
    consumerAgent.providerSession.id
  )
  if (
    !('messages' in history) ||
    !history.messages.some(
      (message) =>
        message.role === 'assistant' &&
        JSON.stringify(message.blocks).includes(content.toString('utf8').trim())
    )
  ) {
    throw new Error('persisted Consumer history does not contain the file content')
  }
  console.log(
    JSON.stringify({
      workflowRunId,
      status: run.status,
      artifactRefs: producer.artifactRefs.length,
      consumerHistory: 'verified'
    })
  )
} catch (error) {
  console.error(String(error))
  process.exitCode = 1
} finally {
  await browser?.close()
  child.kill('SIGTERM')
}
