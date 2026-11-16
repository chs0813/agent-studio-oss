import { element, content, option, bindAction } from './panel-bridge.js'

let offset = 0
let nextOffset = null
let selectionVersion = 0
function clearSessions() {
  selectionVersion++
  element('conversation-session').replaceChildren(
    option('', '请选择原会话 · Choose a conversation')
  )
}
export async function refreshConversation(page = 0) {
  const result = await content('assets.list', { archived: false, offset: page })
  offset = page
  nextOffset = result.nextOffset
  const select = element('conversation-archive')
  select.replaceChildren(option('', '不使用旧归档 · Current native conversation'))
  for (const asset of result.items) {
    if (asset.kind === 'text' && asset.path.toLowerCase().endsWith('.json')) {
      select.append(option(asset.id, asset.name))
    }
  }
  clearSessions()
  element('conversation-prev').disabled = offset === 0
  element('conversation-next').disabled = nextOffset === null
  element('conversation-status').textContent =
    '选择已有岗位并准备草稿；续聊旧历史时先选择归档和原会话 · Select a role and review the draft'
}
async function loadSessions() {
  const assetId = element('conversation-archive').value
  if (!assetId) {
    throw new Error('请先选择已导入的旧历史归档 · Choose an imported history archive')
  }
  clearSessions()
  const version = selectionVersion
  const result = await content('chat.sessions', { assetId })
  if (selectionVersion !== version || element('conversation-archive').value !== assetId) {
    return
  }
  if (result.kind !== 'conversation_sessions' || result.assetId !== assetId) {
    throw new Error('会话列表与所选归档不一致 · Conversation source does not match')
  }
  for (const session of result.sessions) {
    element('conversation-session').append(
      option(
        JSON.stringify([session.storageKey, session.id]),
        `${session.title} · ${session.storageKey} · ${session.messageCount} 条 · ${new Date(session.created).toLocaleString()}`
      )
    )
  }
}
async function prepareConversation() {
  const assetId = element('conversation-archive').value || null
  const selected = element('conversation-session').value
  if (assetId && !selected) {
    throw new Error('请先读取并选择原会话 · Load and select the original conversation')
  }
  const [storageKey, sessionId] = assetId ? JSON.parse(selected) : [null, null]
  const text = element('conversation-question').value
  if (!text.trim()) {
    throw new Error('请输入当前问题 · Enter your question')
  }
  await content('chat.prepare', { assetId, storageKey, sessionId, text })
  element('conversation-status').textContent =
    '草稿已准备；选择已有岗位，在原生会话中检查后发送 · Review and send in the existing role chat'
}
element('conversation-archive').addEventListener('change', clearSessions)
bindAction('conversation-refresh', 'conversation-status', () => refreshConversation())
bindAction('conversation-prev', 'conversation-status', () =>
  refreshConversation(Math.max(0, offset - 50))
)
bindAction('conversation-next', 'conversation-status', () =>
  refreshConversation(nextOffset ?? offset)
)
bindAction('conversation-load', 'conversation-status', loadSessions)
bindAction('conversation-prepare', 'conversation-status', prepareConversation)
