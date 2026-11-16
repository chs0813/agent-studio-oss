import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const DATA = process.env.ORCA_ACCEPTANCE_DATA_DIR
const PORT = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9669')
const APP = process.env.ORCA_ACCEPTANCE_APP ?? '/Applications/Agent Studio.app'
if (!DATA?.startsWith('/tmp/agent-studio-')) {
  throw new Error('Require an existing isolated Agent Studio acceptance directory')
}

const child = spawn(
  `${APP}/Contents/MacOS/Agent Studio`,
  [`--user-data-dir=${DATA}`, `--remote-debugging-port=${PORT}`, '--no-sandbox'],
  {
    env: {
      ...process.env,
      NODE_OPTIONS: undefined,
      ORCA_CODEX_HOME: undefined,
      ORCA_USER_DATA_PATH: join(DATA, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  }
)
let log = ''
child.stdout.on('data', (chunk) => (log += String(chunk)))
child.stderr.on('data', (chunk) => (log += String(chunk)))

let browser
try {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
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
  await page
    .locator('[data-slot="dialog-overlay"]')
    .waitFor({ state: 'visible', timeout: 5_000 })
    .catch(() => undefined)
  if ((await page.locator('[data-slot="dialog-overlay"]').count()) > 0) {
    await page.keyboard.press('Escape')
  }

  const now = Date.now()
  const title = `Installed artifact handoff ${now}`
  const token = `INSTALLEDARTIFACT${now}`
  const fileName = `studio-artifact-${now}.txt`
  const workspacePath = join(DATA, 'live-room-workspace')
  const agents = await page.evaluate(() => window.api.managedAgents.list())
  const producer = agents.find((agent) => agent.id.startsWith('installed-codex-'))
  if (!producer) {
    throw new Error('isolated producer Agent missing')
  }
  const consumer = agents.find(
    (agent) =>
      agent.id.startsWith('installed-consumer-') &&
      agent.workspacePath === workspacePath &&
      agent.providerSession?.id
  )
  if (!consumer) {
    throw new Error('isolated consumer Agent missing; do not mint another test session')
  }
  let consumerSessionId = consumer.providerSession.id
  if (process.env.ORCA_ACCEPTANCE_REBIND_EMPTY_CONSUMER === '1') {
    const rebound = await page.evaluate(async (agent) => {
      const { providerSession: _emptySession, ...stableAgent } = agent
      await window.api.managedAgents.upsert(stableAgent)
      return window.api.nativeChat.createSession({
        agent: 'codex',
        managedAgentId: agent.id,
        cwd: agent.workspacePath
      })
    }, consumer)
    if (!rebound.ok) {
      throw new Error(`isolated consumer rebind failed: ${rebound.error}`)
    }
    consumerSessionId = rebound.sessionId
  }

  await page.getByText('工作流', { exact: true }).first().click()
  await page.getByRole('button', { name: /Refresh Workflow|刷新工作流/i }).click()
  await page
    .getByRole('button', { name: /New workflow|新建工作流/i })
    .first()
    .click()
  await page.locator('[data-workflow-template="artifact-handoff"]').click()
  await page.locator('#workflow-title').fill(title)
  await page
    .locator('#workflow-prompt')
    .fill(
      `在当前工作目录只创建文件 ${fileName}。文件完整内容必须是 ${token} 后接一个换行。完成后简要回复文件名。`
    )
  await page.locator('#workflow-agent').selectOption(producer.id)
  await page.locator('#workflow-secondary-agent').selectOption(consumer.id)
  await page.getByRole('button', { name: /Save W2 draft|保存 W2 草稿/i }).click()
  await page.getByRole('button', { name: /^(Publish version|发布版本)$/i }).click()
  await page.getByRole('button', { name: /Run published version|运行已发布版本/i }).click()

  const waitForStatus = async (expected, timeoutMs) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const run = await page.evaluate(async (workflowTitle) => {
        const runs = await window.api.workflow.list()
        return runs.find((entry) => entry.definition.title === workflowTitle) ?? null
      }, title)
      if (run?.status === expected) {
        return run
      }
      if (run && ['failed', 'blocked', 'cancelled'].includes(run.status)) {
        throw new Error(`artifact handoff ${run.status}: ${JSON.stringify(run.nodes)}`)
      }
      await page.waitForTimeout(500)
    }
    throw new Error(`artifact handoff did not reach ${expected}`)
  }

  const waiting = await waitForStatus('waiting_approval', 180_000)
  if (waiting.executionAuthority !== 'native_orchestration') {
    throw new Error('artifact handoff was routed outside native orchestration')
  }
  const filePath = join(workspacePath, fileName)
  if (!existsSync(filePath) || readFileSync(filePath, 'utf8') !== `${token}\n`) {
    throw new Error('producer did not create the exact isolated file')
  }
  await page
    .locator(`[data-workflow-context-id="${waiting.workflowRunId}"]`)
    .getByRole('button', { name: /批准|Approve/i })
    .last()
    .click({ timeout: 30_000 })
  const completed = await waitForStatus('completed', 180_000)
  const producerNode = completed.nodes.find((node) => node.nodeId === 'task-1')
  const consumerNode = completed.nodes.find((node) => node.nodeId === 'task-2')
  let consumerSawToken = false
  const historyDeadline = Date.now() + 30_000
  while (Date.now() < historyDeadline) {
    const history = await page.evaluate(
      (sessionId) => window.api.nativeChat.readSession('codex', sessionId, 100),
      consumerSessionId
    )
    consumerSawToken =
      'messages' in history &&
      history.messages.some(
        (message) => message.role === 'assistant' && JSON.stringify(message.blocks).includes(token)
      )
    if (consumerSawToken) {
      break
    }
    await page.waitForTimeout(500)
  }
  if (
    waiting.workflowRunId !== completed.workflowRunId ||
    completed.executionAuthority !== 'native_orchestration' ||
    !producerNode?.artifactRefs?.length ||
    consumerNode?.status !== 'completed' ||
    !consumerSawToken
  ) {
    throw new Error(
      `artifact reference or consumer receipt missing: ${JSON.stringify({
        workflowRunId: completed.workflowRunId,
        artifactRefs: producerNode?.artifactRefs?.length ?? 0,
        consumerStatus: consumerNode?.status ?? 'missing',
        consumerSawToken
      })}`
    )
  }
  await page.screenshot({ path: join(DATA, 'shots', '08-installed-artifact-handoff.png') })
  console.log(
    JSON.stringify({
      workflowRunId: completed.workflowRunId,
      status: completed.status,
      artifactRefs: producerNode.artifactRefs.length,
      reusedProducer: producer.id,
      reusedConsumer: consumer.id,
      consumerSawToken
    })
  )
} catch (error) {
  console.error(String(error))
  console.error(log.split('\n').slice(-12).join('\n'))
  process.exitCode = 1
} finally {
  await browser?.close()
  child.kill('SIGTERM')
}
