import { Database } from 'bun:sqlite'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

function roomFacts(directory, roomId, agentId) {
  const db = new Database(join(directory, 'user-data', 'room-v2.sqlite'), { readonly: true })
  try {
    const binding = db
      .query(
        'SELECT binding_json FROM room_conversation_bindings WHERE room_id = ? AND agent_id = ?'
      )
      .get(roomId, agentId)
    const deliveries = db
      .query('SELECT delivery_json FROM room_deliveries WHERE room_id = ? AND agent_id = ?')
      .all(roomId, agentId)
    return {
      binding: binding ? JSON.parse(binding.binding_json) : null,
      deliveries: deliveries.map((entry) => JSON.parse(entry.delivery_json))
    }
  } finally {
    db.close()
  }
}

async function agentState(page, agentId, roomId) {
  return page.evaluate(
    async ({ agentId, roomId }) => {
      const agent = (await window.api.managedAgents.list()).find((entry) => entry.id === agentId)
      const profile = (await window.api.managedAgents.getDirectory()).profiles.find(
        (entry) => entry.agentId === agentId
      )
      const events = roomId
        ? (await window.api.roomV2.listEvents({ roomId, limit: 100 })).events
        : []
      return { agent, profile, events }
    },
    { agentId, roomId }
  )
}

async function showRoom(page, roomId, response, screenshot) {
  await page
    .getByText(/^(Collaboration Room|协作 Room|Rooms|群聊)$/)
    .first()
    .click()
  await page.locator(`[data-room-list-item="${roomId}"]`).click()
  await page
    .locator('[data-room-v2-timeline]')
    .getByText(response, { exact: true })
    .waitFor({ state: 'visible' })
  await page.screenshot({ path: screenshot })
}

export async function verifyRoleTemplateRoomTurn(page, directory, agentId) {
  const before = await agentState(page, agentId)
  const privateApplication = before.profile?.templateApplications?.at(-1)
  if (
    !['grok', 'claude', 'hermes', 'openclaw'].includes(before.agent?.system) ||
    privateApplication?.evidence !== 'native-completed'
  ) {
    throw new Error(
      'Room comparison requires the same Agent with a completed isolated private template turn'
    )
  }
  const runKey = Date.now()
  const system = before.agent.system
  writeFileSync(
    join(directory, `org5-${system}-room-turn-attempted`),
    'One new isolated Room turn; do not resend.\n',
    { flag: 'wx' }
  )
  const prepared = await page.evaluate(
    async ({ agentId, runKey }) => {
      const room = await window.api.roomV2.createRoom({
        title: `ORG5 same-Agent template ${runKey}`,
        defaultPolicy: 'mention_only',
        memberAgentIds: [agentId],
        idempotencyKey: `org5-template-room-${runKey}`
      })
      await window.api.roomV2.issueGrant({
        roomId: room.room.id,
        agentId,
        maxRoundTrips: 1,
        idempotencyKey: `org5-template-room-grant-${runKey}`
      })
      const event = await window.api.roomV2.appendMessage({
        roomId: room.room.id,
        targetAgentId: agentId,
        idempotencyKey: `org5-template-room-request-${runKey}`,
        body: '这是群聊中的岗位上下文验证。只输出 JSON，字段为 template_id、template_version、verification_token，值从你的岗位模板和实例定制内容读取。不要调用工具、不要读写文件。'
      })
      const wake = await window.api.roomV2.deliverMessage(event)
      return { roomId: room.room.id, event, wake }
    },
    { agentId, runKey }
  )
  return verifyRoleTemplateRoomCompletion(page, directory, agentId, prepared)
}

export async function verifyRoleTemplateRoomCompletion(page, directory, agentId, prepared) {
  const before = await agentState(page, agentId)
  const system = before.agent.system
  const privateApplication = before.profile?.templateApplications?.findLast(
    (entry) => entry.sessionId === before.agent.providerSession?.id
  )
  const observedPath = join(directory, `org5-${system}-room-turn-observed.json`)
  writeFileSync(observedPath, JSON.stringify({ status: 'started', agentId, ...prepared }, null, 2))
  if (prepared.wake.state === 'rejected') {
    throw new Error(`Room wake rejected: ${prepared.wake.reason}`)
  }
  let state
  let facts
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    state = await agentState(page, agentId, prepared.roomId)
    facts = roomFacts(directory, prepared.roomId, agentId)
    const delivery = facts.deliveries[0]
    if (['failed', 'held', 'cancelled', 'unknown'].includes(delivery?.status)) {
      writeFileSync(
        observedPath,
        JSON.stringify({ status: 'failed', agentId, prepared, state, facts }, null, 2)
      )
      throw new Error(`Room turn not completed: ${delivery.status}/${delivery.reason}`)
    }
    if (
      delivery?.status === 'completed' &&
      state.profile?.templateApplications?.some(
        (entry) =>
          entry.sessionId === facts.binding?.sessionRef &&
          (system === 'claude' || entry.turnId === delivery.nativeTurnId)
      )
    ) {
      break
    }
    await page.waitForTimeout(500)
  }
  const delivery = facts.deliveries[0]
  const roomSessionId = facts.binding?.sessionRef
  const application = state.profile?.templateApplications?.find(
    (entry) =>
      entry.sessionId === roomSessionId &&
      (system === 'claude' || entry.turnId === delivery?.nativeTurnId)
  )
  const replies = state.events.filter(
    (event) =>
      event.actor.kind === 'agent' &&
      event.actor.id === agentId &&
      event.replyToMessageId === prepared.event.id
  )
  const response = replies[0]?.body ?? ''
  const history = roomSessionId
    ? await page.evaluate(
        async ({ system, sessionId }) => window.api.nativeChat.readSession(system, sessionId, 40),
        { system, sessionId: roomSessionId }
      )
    : null
  const users =
    history?.messages
      ?.filter((message) => message.role === 'user')
      .flatMap((message) => message.blocks)
      .filter((block) => block.type === 'text')
      .map((block) => block.text) ?? []
  const observed = {
    status: 'observed',
    system,
    agentId,
    prepared,
    privateApplication,
    application,
    response,
    replies,
    facts,
    providerMessageIds: history?.messages
      ?.filter((entry) => entry.role === 'assistant')
      .map((entry) => entry.id),
    deliveryCorrelation:
      system === 'claude'
        ? 'local-native-turn'
        : system === 'hermes'
          ? 'durable-hermes-receipt'
          : 'native-acp-correlation',
    userMessages: users
  }
  writeFileSync(observedPath, JSON.stringify(observed, null, 2))
  if (
    delivery?.status !== 'completed' ||
    facts.deliveries.length !== 1 ||
    replies.length !== 1 ||
    !application
  ) {
    throw new Error('Room template round lacks one matched completed turn, application and reply')
  }
  if (
    system === 'claude' &&
    (!delivery.nativeTurnId.startsWith(`native-turn:${roomSessionId}:`) ||
      !observed.providerMessageIds?.includes(application.turnId))
  ) {
    throw new Error(
      'Claude local delivery and provider message do not belong to the completed isolated session'
    )
  }
  if (
    roomSessionId === before.agent.providerSession.id ||
    application.contextHash !== privateApplication.contextHash ||
    application.evidence !== 'native-completed'
  ) {
    throw new Error('Room used a different profile or replaced the private session')
  }
  if (
    !response.includes(`ORG5-${system.toUpperCase()}-CONTEXT-RECEIVED`) ||
    !response.includes(application.templateId) ||
    !response.includes(application.version)
  ) {
    throw new Error('Room response did not reflect the existing Agent template and customization')
  }
  if (
    users.length !== 1 ||
    !users[0].includes(before.profile.roleTemplate.contentHash) ||
    !users[0].includes(before.profile.templateCustomization)
  ) {
    throw new Error(
      'Dedicated Room transcript lacks the Agent template or contains prior user history'
    )
  }
  for (const field of ['roleTemplate', 'templateCustomization', 'assignments']) {
    if (JSON.stringify(state.profile[field]) !== JSON.stringify(before.profile[field])) {
      throw new Error(`Room changed Agent configuration: ${field}`)
    }
  }
  if (
    JSON.stringify(state.agent.providerSession) !== JSON.stringify(before.agent.providerSession)
  ) {
    throw new Error('Room changed the Agent private session or model')
  }
  await showRoom(
    page,
    prepared.roomId,
    response,
    join(directory, `org5-${system}-room-template-reply.png`)
  )
  const passed = {
    ...observed,
    status: 'passed',
    sameAgentTemplate: true,
    privateSessionUnchanged: true,
    separateHistory: true,
    replyCount: 1,
    providerTurnsRun: 1
  }
  writeFileSync(observedPath, JSON.stringify(passed, null, 2))
  return passed
}

export async function verifyRoleTemplateRoomRestart(page, directory, before) {
  const after = await agentState(page, before.agentId, before.prepared.roomId)
  const facts = roomFacts(directory, before.prepared.roomId, before.agentId)
  const application = after.profile?.templateApplications?.find(
    (entry) =>
      entry.sessionId === before.application.sessionId && entry.turnId === before.application.turnId
  )
  const replies = after.events.filter((event) => event.id === before.replies[0].id)
  if (
    JSON.stringify(application) !== JSON.stringify(before.application) ||
    facts.binding?.status !== 'active' ||
    facts.deliveries[0]?.status !== 'completed' ||
    replies.length !== 1 ||
    replies[0].body !== before.response ||
    after.agent?.providerSession?.id !== before.privateApplication.sessionId
  ) {
    throw new Error('Room template evidence or private Agent binding changed after restart')
  }
  await showRoom(
    page,
    before.prepared.roomId,
    before.response,
    join(directory, `org5-${before.system ?? 'grok'}-room-template-restored.png`)
  )
  const result = { ...before, restartPersisted: true, restartProviderTurnsRun: 0 }
  writeFileSync(
    join(directory, `org5-${before.system ?? 'grok'}-room-restart-observed.json`),
    JSON.stringify(result, null, 2)
  )
  return result
}
