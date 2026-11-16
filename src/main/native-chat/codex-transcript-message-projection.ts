import type { NativeChatMessage } from '../../shared/native-chat-types'

const CODEX_DUAL_RECORD_MAX_GAP_MS = 10
const CODEX_CANONICAL_USER_ITEM_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function isConversationMessage(
  message: NativeChatMessage
): message is NativeChatMessage & { role: 'user' | 'assistant' } {
  return message.role === 'user' || message.role === 'assistant'
}

function messageBlocksKey(message: NativeChatMessage): string {
  return JSON.stringify(message.blocks)
}

function isCodexHostBootstrapEnvelope(message: NativeChatMessage): boolean {
  if (
    message.role !== 'user' ||
    message.source !== 'transcript' ||
    message.blocks.length === 0 ||
    message.blocks.some((block) => block.type !== 'text')
  ) {
    return false
  }
  const text = message.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim()
  const contextTag = text.includes('<environment_context>')
    ? 'environment_context'
    : text.includes('<app-context>')
      ? 'app-context'
      : null
  const hostPrefix =
    (text.startsWith('<recommended_plugins>') && text.includes('</recommended_plugins>')) ||
    text.startsWith('# AGENTS.md instructions')
  return (
    hostPrefix &&
    /^# AGENTS\.md instructions(?: for [^\n]+)?$/m.test(text) &&
    text.includes('<INSTRUCTIONS>') &&
    text.includes('</INSTRUCTIONS>') &&
    contextTag !== null &&
    text.includes(`</${contextTag}>`)
  )
}

/** Codex re-sends its environment as a user item whenever the folder or permissions change,
 *  and its desktop app injects page notices the same way;
 *  a message that is only that block is host context, not something the user typed. */
function isCodexEnvironmentContextOnly(message: NativeChatMessage): boolean {
  if (
    message.role !== 'user' ||
    message.source !== 'transcript' ||
    message.blocks.length === 0 ||
    message.blocks.some((block) => block.type !== 'text')
  ) {
    return false
  }
  const text = message.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n')
    .trim()
  // Also the app-page notices the Codex desktop app injects (e.g. external_codex_apps_open_page).
  return /^<(environment_context|external_codex_[a-z_]+)>[\s\S]*<\/\1>$/.test(text)
}

function isAdjacentCodexDualRecord(
  previous: NativeChatMessage,
  current: NativeChatMessage
): boolean {
  if (
    !isConversationMessage(previous) ||
    !isConversationMessage(current) ||
    previous.role !== 'user' ||
    previous.role !== current.role ||
    previous.source !== 'transcript' ||
    current.source !== 'transcript' ||
    !previous.id.startsWith('msg_') ||
    !CODEX_CANONICAL_USER_ITEM_ID.test(current.id) ||
    previous.timestamp === null ||
    current.timestamp === null
  ) {
    return false
  }
  if (previous.turnId && current.turnId) {
    return (
      previous.turnId === current.turnId && messageBlocksKey(previous) === messageBlocksKey(current)
    )
  }
  const gap = current.timestamp - previous.timestamp
  // UUIDv7 pairs retain their creation prefix even when the event is emitted later.
  const sameCreation =
    CODEX_CANONICAL_USER_ITEM_ID.test(previous.id.slice(4)) &&
    current.id[14] === '7' &&
    previous.id.slice(4, 28) === current.id.slice(0, 24)
  return (
    gap >= 0 &&
    (gap <= CODEX_DUAL_RECORD_MAX_GAP_MS || sameCreation) &&
    messageBlocksKey(previous) === messageBlocksKey(current)
  )
}

function isLegacyCodexDualRecord(
  previous: NativeChatMessage,
  current: NativeChatMessage,
  fallbackPrefix: string
): boolean {
  if (
    previous.role !== current.role ||
    previous.source === current.source ||
    !['hook', 'transcript'].includes(previous.source) ||
    !['hook', 'transcript'].includes(current.source) ||
    !previous.id.startsWith(fallbackPrefix) ||
    !current.id.startsWith(fallbackPrefix)
  ) {
    return false
  }
  const sameInstant =
    previous.timestamp === null && current.timestamp === null
      ? true
      : previous.timestamp !== null &&
        current.timestamp !== null &&
        Math.abs(current.timestamp - previous.timestamp) <= CODEX_DUAL_RECORD_MAX_GAP_MS
  return sameInstant && messageBlocksKey(previous) === messageBlocksKey(current)
}

/** Prefer canonical Codex turn records while retaining old response-only histories. */
export function projectCodexTranscriptMessages(
  messages: readonly NativeChatMessage[],
  filePath: string,
  omitFirstHostBootstrap = true
): NativeChatMessage[] {
  const fallbackPrefix = `${filePath}:`
  const canonicalRoles = new Set(
    messages
      .filter(
        (message) =>
          (message.role === 'user' || message.role === 'assistant') &&
          !message.id.startsWith(fallbackPrefix)
      )
      .map((message) => message.role)
  )
  const hasCanonicalTurn = canonicalRoles.has('user') && canonicalRoles.has('assistant')
  const projected = hasCanonicalTurn
    ? messages.filter(
        (message) =>
          (message.role !== 'user' && message.role !== 'assistant') ||
          message.source !== 'transcript' ||
          !message.id.startsWith(fallbackPrefix)
      )
    : [...messages]

  const firstUserTranscriptIndex = projected.findIndex(
    (message) => message.role === 'user' && message.source === 'transcript'
  )
  const withoutBootstrap = projected.filter(
    (message, index) =>
      !isCodexEnvironmentContextOnly(message) &&
      (!omitFirstHostBootstrap ||
        index !== firstUserTranscriptIndex ||
        !isCodexHostBootstrapEnvelope(message))
  )

  const byId = new Map<string, number>()
  const legacyPairedIndexes = new Set<number>()
  const result: NativeChatMessage[] = []
  let previousConversationIndex: number | null = null
  for (const message of withoutBootstrap) {
    if (!isConversationMessage(message)) {
      result.push(message)
      continue
    }
    const identicalIdIndex = byId.get(message.id)
    if (identicalIdIndex !== undefined) {
      if (result[identicalIdIndex]?.source === 'hook' && message.source === 'transcript') {
        result[identicalIdIndex] = message
      }
      continue
    }
    const previousIndex = previousConversationIndex
    const previous = previousIndex === null ? null : result[previousIndex]
    if (
      previousIndex !== null &&
      previousIndex === result.length - 1 &&
      !legacyPairedIndexes.has(previousIndex) &&
      previous &&
      isLegacyCodexDualRecord(previous, message, fallbackPrefix)
    ) {
      byId.set(message.id, previousIndex)
      legacyPairedIndexes.add(previousIndex)
      if (message.source === 'hook') {
        result[previousIndex] = message
      }
      continue
    }
    if (previousIndex !== null && previous && isAdjacentCodexDualRecord(previous, message)) {
      byId.set(message.id, previousIndex)
      result[previousIndex] = message
      continue
    }
    previousConversationIndex = result.length
    byId.set(message.id, result.length)
    result.push(message)
  }
  return result
}
