import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
export async function runColdStartBusinessAcceptance({
  ROOM_LIVE,
  WORKFLOW_LIVE,
  ARTIFACT_LIVE,
  DATA,
  page,
  fail,
  clickVisibleLocalizedText,
  SHOTS
}) {
  let workflowAgentId = null
  if (ROOM_LIVE) {
    const workspacePath = join(DATA, 'live-room-workspace')
    mkdirSync(workspacePath, { recursive: true })
    const live = await page
      .evaluate(async (workspacePath) => {
        const api = window.api
        const runId = Date.now()
        const grokId = `installed-grok-${runId}`
        const codexId = `installed-codex-${runId}`
        const token = `INSTALLEDROOM${runId}`
        const createdAt = new Date().toISOString()
        for (const [agentId, system] of [
          [grokId, 'grok'],
          [codexId, 'codex']
        ]) {
          await api.managedAgents.upsert({
            id: agentId,
            system,
            displayName: `Acceptance ${system}`,
            workspaceId: 'global-floating-terminal',
            workspacePath,
            createdAt,
            lastOpenedAt: createdAt,
            tabId: `acceptance-tab-${system}-${runId}`
          })
          const created = await api.nativeChat.createSession({
            agent: system,
            managedAgentId: agentId,
            cwd: workspacePath
          })
          if (!created.ok) {
            return { error: `native session create failed for ${system}: ${created.error}` }
          }
          if (system === 'codex') {
            const sent = await api.nativeChat.send(
              system,
              created.sessionId,
              '仅回复 INSTALLED_DIRECT_READY',
              { managedAgentId: agentId, cwd: workspacePath }
            )
            if (!sent.ok) {
              return { error: `Codex direct send failed: ${sent.error}` }
            }
            let materialized = false
            const deadline = Date.now() + 120_000
            while (Date.now() < deadline) {
              const history = await api.nativeChat.readSession(system, created.sessionId, 50)
              if (
                'messages' in history &&
                history.messages.some((message) => message.role === 'assistant')
              ) {
                materialized = true
                break
              }
              await new Promise((resolve) => setTimeout(resolve, 300))
            }
            if (!materialized) {
              return { error: 'Codex direct session did not produce durable history' }
            }
          }
        }
        const status = await api.roomV2.getStatus()
        const snapshot = await api.roomV2.createRoom({
          title: `Installed Room acceptance ${runId}`,
          defaultPolicy: 'mention_only',
          memberAgentIds: [grokId, codexId],
          idempotencyKey: `installed-room-${runId}`
        })
        await api.roomV2.issueGrant({
          roomId: snapshot.room.id,
          agentId: grokId,
          maxRoundTrips: 1,
          idempotencyKey: `installed-grant-${runId}`
        })
        const event = await api.roomV2.appendMessage({
          roomId: snapshot.room.id,
          targetAgentId: grokId,
          idempotencyKey: `installed-start-${runId}`,
          body:
            `你是 Grok，负责发起一次跨 Agent 提问。不要调用任何工具。` +
            `你的最终回复必须只有一行，原样写出：@Acceptance codex 请只回复 ${token}`
        })
        return {
          roomId: snapshot.room.id,
          title: snapshot.room.title,
          event,
          token,
          status,
          codexId
        }
      }, workspacePath)
      .catch((error) => ({ error: String(error) }))
    if (live.error) {
      fail(live.error)
    }
    workflowAgentId = live.codexId
    await clickVisibleLocalizedText(['Collaboration Room', '协作 Room'], 'Room')
    await page.locator(`[data-room-list-item="${live.roomId}"]`).waitFor({
      state: 'visible',
      timeout: 20_000
    })
    const wake = await page
      .evaluate((event) => window.api.roomV2.deliverMessage(event), live.event)
      .catch((error) => ({ state: 'rejected', reason: String(error) }))
    if (wake.state === 'rejected') {
      fail(`installed Room wake rejected: ${wake.reason ?? 'unknown'}`)
    }
    const deadline = Date.now() + 180_000
    let matched = false
    while (Date.now() < deadline) {
      const events = await page.evaluate(
        (roomId) => window.api.roomV2.listEvents({ roomId, limit: 100 }),
        live.roomId
      )
      matched = events.events.some(
        (event) => event.agentExchange?.phase === 'response' && event.body === live.token
      )
      if (matched) {
        break
      }
      await page.waitForTimeout(500)
    }
    if (!matched) {
      fail('installed Room cross-provider response did not appear')
    }
    await page.locator(`[data-room-list-item="${live.roomId}"]`).click()
    await page.screenshot({ path: `${SHOTS}/05-live-room.png` })
    console.log(
      'INSTALLED ROOM:',
      JSON.stringify({
        roomId: live.roomId,
        wakeState: wake.state,
        responseMatched: matched,
        roomVisible: true
      })
    )
  }

  if (WORKFLOW_LIVE && workflowAgentId) {
    const workflowTitle = `Installed native approval ${Date.now()}`
    const workflowToken = `INSTALLEDWORKFLOW${Date.now()}`
    await clickVisibleLocalizedText(['Workflow', '工作流'], 'Workflow')
    await page.getByRole('button', { name: /Refresh Workflow|刷新工作流/i }).click()
    await page
      .getByRole('button', { name: /New workflow|新建工作流/i })
      .first()
      .click()
    await page.locator('[data-workflow-template="approval-gate"]').click()
    await page.locator('#workflow-title').fill(workflowTitle)
    await page.locator('#workflow-prompt').fill(`仅回复 ${workflowToken}，不要调用工具。`)
    await page.locator('#workflow-agent').selectOption(workflowAgentId)
    await page.getByRole('button', { name: /Save W2 draft|保存 W2 草稿/i }).click()
    await page.getByRole('button', { name: /^(Publish version|发布版本)$/i }).click()
    await page.getByRole('button', { name: /Run published version|运行已发布版本/i }).click()
    const waitForRunStatus = async (expected, timeoutMs) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const run = await page.evaluate(async (title) => {
          const runs = await window.api.workflow.list()
          return runs.find((entry) => entry.definition.title === title) ?? null
        }, workflowTitle)
        if (run?.status === expected) {
          return run
        }
        if (run && ['failed', 'cancelled'].includes(run.status)) {
          fail(`installed Workflow reached ${run.status}: ${JSON.stringify(run.nodes)}`)
        }
        await page.waitForTimeout(500)
      }
      fail(`installed Workflow did not reach ${expected}`)
    }
    const waiting = await waitForRunStatus('waiting_approval', 180_000)
    await page.locator('[data-canvas-approve]').last().click()
    const completed = await waitForRunStatus('completed', 60_000)
    if (
      waiting.workflowRunId !== completed.workflowRunId ||
      !completed.nodes.some((node) => node.kind === 'approval' && node.status === 'completed')
    ) {
      fail('installed Workflow did not complete its selected approval run')
    }
    await page.screenshot({ path: `${SHOTS}/06-live-workflow.png` })
    console.log(
      'INSTALLED WORKFLOW:',
      JSON.stringify({
        workflowRunId: completed.workflowRunId,
        status: completed.status,
        approvalCompleted: true
      })
    )
  }

  if (ARTIFACT_LIVE && workflowAgentId) {
    const now = Date.now()
    const title = `Installed artifact handoff ${now}`
    const token = `INSTALLEDARTIFACT${now}`
    const fileName = `studio-artifact-${now}.txt`
    const workspacePath = join(DATA, 'live-room-workspace')
    const consumerId = `installed-consumer-${now}`
    const consumer = await page.evaluate(
      async ({ consumerId, workspacePath }) => {
        const createdAt = new Date().toISOString()
        await window.api.managedAgents.upsert({
          id: consumerId,
          system: 'codex',
          displayName: 'Acceptance artifact consumer',
          workspaceId: 'global-floating-terminal',
          workspacePath,
          createdAt,
          lastOpenedAt: createdAt,
          tabId: `acceptance-tab-${consumerId}`
        })
        return window.api.nativeChat.createSession({
          agent: 'codex',
          managedAgentId: consumerId,
          cwd: workspacePath
        })
      },
      { consumerId, workspacePath }
    )
    if (!consumer.ok) {
      fail(`artifact consumer session creation failed: ${consumer.error}`)
    }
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
    await page.locator('#workflow-agent').selectOption(workflowAgentId)
    await page.locator('#workflow-secondary-agent').selectOption(consumerId)
    await page.getByRole('button', { name: /Save W2 draft|保存 W2 草稿/i }).click()
    await page.getByRole('button', { name: /^(Publish version|发布版本)$/i }).click()
    await page.getByRole('button', { name: /Run published version|运行已发布版本/i }).click()
    const waitForArtifactStatus = async (expected, timeoutMs) => {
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
          fail(`installed artifact handoff reached ${run.status}: ${JSON.stringify(run.nodes)}`)
        }
        await page.waitForTimeout(500)
      }
      fail(`installed artifact handoff did not reach ${expected}`)
    }
    const waiting = await waitForArtifactStatus('waiting_approval', 180_000)
    const filePath = join(workspacePath, fileName)
    if (!existsSync(filePath) || readFileSync(filePath, 'utf8') !== `${token}\n`) {
      fail('artifact producer did not create the exact isolated file')
    }
    await page.locator('[data-canvas-approve]').last().click({ timeout: 30_000 })
    const completed = await waitForArtifactStatus('completed', 180_000)
    const producer = completed.nodes.find((node) => node.nodeId === 'task-1')
    const consumed = completed.nodes.find((node) => node.nodeId === 'task-2')
    const history = await page.evaluate(
      (sessionId) => window.api.nativeChat.readSession('codex', sessionId, 100),
      consumer.sessionId
    )
    const consumerSawToken =
      'messages' in history &&
      history.messages.some(
        (message) => message.role === 'assistant' && JSON.stringify(message.blocks).includes(token)
      )
    if (
      completed.workflowRunId !== waiting.workflowRunId ||
      !producer?.artifactRefs?.length ||
      consumed?.status !== 'completed' ||
      !consumerSawToken
    ) {
      fail('installed artifact handoff lost its artifact or consumer evidence')
    }
    await page.screenshot({ path: `${SHOTS}/07-live-artifact-handoff.png` })
    console.log(
      'INSTALLED ARTIFACT HANDOFF:',
      JSON.stringify({
        workflowRunId: completed.workflowRunId,
        status: completed.status,
        artifactRefs: producer.artifactRefs.length,
        consumerSawToken
      })
    )
  }
}
