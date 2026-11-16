import { join } from 'node:path'
import { NativeChatMessageQueueStore } from '../../src/main/native-chat/native-chat-message-queue-store.ts'
import { nativeChatQueueScopeKey } from '../../src/shared/native-chat-message-queue.ts'

const binding = { agent: 'grok', sessionId: 'ui-fixture-grok-session' }
const cases = [
  ['grok_model_switch_unsupported', '此 Grok 会话不能切换模型，请新建会话。'],
  ['grok_model_binding_unverifiable', '无法核实此 Grok 会话的模型，消息未发送，请核验原会话。'],
  ['native_chat_queue_dispatch_failed', '发送失败']
]

export function seedModelQueueFixtures(directory) {
  const store = new NativeChatMessageQueueStore(
    join(directory, 'user-data', 'native-chat-message-queue.sqlite')
  )
  try {
    const now = new Date().toISOString()
    for (const [errorCode] of cases) {
      const item = {
        hostKey: 'local',
        binding,
        id: `ui-fixture-${errorCode}`,
        idempotencyKey: `ui-fixture-${errorCode}`,
        text: `UI fixture ${errorCode}`,
        status: 'failed',
        errorCode,
        createdAt: now,
        updatedAt: now
      }
      store.insert(nativeChatQueueScopeKey(item), item)
    }
  } finally {
    store.close()
  }
}

export async function verifyModelQueueUi(page, directory) {
  await page
    .getByText(/^(Agent chats|智能体会话|会话)$/)
    .first()
    .click()
  await page.locator('[data-agent-session-system="grok"]').click()
  await page
    .locator('[data-agent-instance]')
    .filter({ has: page.getByText('UI acceptance grok', { exact: true }) })
    .first()
    .click()
  const queue = page.getByRole('region', { name: '消息队列' })
  await queue.waitFor({ state: 'visible' })
  const observed = []
  for (const [errorCode, label] of cases) {
    const row = queue
      .locator('[data-queue-status="failed"]')
      .filter({ hasText: `UI fixture ${errorCode}` })
    await row.getByText(label, { exact: true }).waitFor({ state: 'visible' })
    const retryCount = await row.getByRole('button', { name: '重试', exact: true }).count()
    if (retryCount !== (errorCode.startsWith('grok_model_') ? 0 : 1)) {
      throw new Error(`Wrong retry availability for ${errorCode}`)
    }
    observed.push({ errorCode, labelVisible: true, retryCount, messagePreserved: true })
  }
  await page.screenshot({ path: join(directory, 'model-binding-queue.png') })
  const cancelledId = `ui-fixture-${cases[0][0]}`
  await queue
    .locator('[data-queue-status="failed"]')
    .filter({ hasText: `UI fixture ${cases[0][0]}` })
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await queue.getByText(`UI fixture ${cases[0][0]}`, { exact: true }).waitFor({ state: 'hidden' })
  const snapshot = await page.evaluate(
    (scope) => window.api.nativeChat.getQueue(scope.agent, scope.sessionId, scope),
    binding
  )
  if (snapshot.items.find((item) => item.id === cancelledId)?.status !== 'cancelled') {
    throw new Error('Queue cancellation was not persisted')
  }
  return { fixtureOnly: true, cases: observed, cancellationPersisted: true, providerTurnsRun: 0 }
}
