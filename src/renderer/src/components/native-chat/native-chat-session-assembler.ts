import {
  isTextBlock,
  NATIVE_CHAT_SOURCE_PRIORITY,
  type AgentType,
  type NativeChatMessage,
  type NativeChatSession,
  type NativeChatSessionStatus
} from '../../../../shared/native-chat-types'
import { NATIVE_CHAT_STREAMING_ID } from '../../../../shared/native-chat-streaming'
import {
  hasImagePromptMarker,
  isImageSourceUserTurn,
  normalizeImageTranscriptMessages
} from '../../../../shared/native-chat-image-transcript-markers'
import { isLaunchPromptMessageId, isPendingMessageId } from './native-chat-pending'

/** Messages grouped by source. Higher-priority sources (transcript > hook >
 *  scrape) supersede lower ones when they describe the same turn. */
export type NativeChatSources = {
  transcript?: NativeChatMessage[]
  hook?: NativeChatMessage[]
  scrape?: NativeChatMessage[]
}

export type AssembleNativeChatSessionInput = {
  sources: NativeChatSources
  sessionId: string | null
  agent: AgentType
  /** Overrides the derived status. The derived value is 'empty' when no
   *  messages survive merge, otherwise 'ready'. Callers pass 'loading',
   *  'working', or 'error' when out-of-band signals apply. */
  status?: NativeChatSessionStatus
  error?: string
}

// Why: a turn can surface from several sources with different ids (a hook event
// and the transcript record for the same assistant reply rarely share an id).
// We dedup on an explicit `turnId` when present; otherwise fall back to
// role + normalized text so the same logical turn collapses to one message.
// Normalization lowercases and collapses whitespace so cosmetic ANSI/scrape
// differences don't defeat the match. The fallback only ever merges records of
// DIFFERENT sources (gated in mergeOne), so two identical SAME-source prompts
// stay distinct (#10). Timestamp is deliberately NOT folded into the key: a
// scrape copy of a turn often has a null timestamp while the transcript copy
// has a real one, and folding it would wrongly stop that legitimate
// cross-source pair from collapsing.
function turnKey(message: NativeChatMessage): string {
  if (message.turnId) {
    // A provider turn may contain both the user's prompt and the assistant's
    // reply. Role is therefore part of the identity: repeated delivery frames
    // for one role collapse, while the two sides of the conversation remain.
    return `turn:${message.turnId}:${message.role}`
  }
  const text = message.blocks
    .filter(isTextBlock)
    .map((block) => block.text)
    .join(' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
  // Why: two same-role messages with no turnId and no text (e.g. distinct
  // tool-call-only turns) would otherwise share `${role}:` and the second would
  // be dropped. Fold a digest of the non-text blocks (tool name+input, result
  // output) into the key so different tool turns stay distinct.
  return `${message.role}:${text}:${nonTextBlockDigest(message)}`
}

function nonTextBlockDigest(message: NativeChatMessage): string {
  const parts: string[] = []
  for (const block of message.blocks) {
    if (block.type === 'tool-call') {
      parts.push(`call:${block.name}:${stableStringify(block.input)}`)
    } else if (block.type === 'tool-result') {
      parts.push(`result:${block.output}`)
    } else if (block.type === 'image-ref') {
      parts.push(`image:${block.path ?? block.url ?? block.alt ?? ''}`)
    }
  }
  return parts.join('|')
}

function stableStringify(value: unknown): string {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function supersedes(candidate: NativeChatMessage, existing: NativeChatMessage): boolean {
  const candidateRank = NATIVE_CHAT_SOURCE_PRIORITY[candidate.source]
  const existingRank = NATIVE_CHAT_SOURCE_PRIORITY[existing.source]
  return candidateRank > existingRank
}

/** Keep the authoritative message body/identity while carrying forward timestamp
 * evidence from another source for the same logical message. Grok writes its
 * timestamp-less chat_history row before updates.jsonl has always flushed the
 * correlated provider timestamp, so the transcript can briefly outrank a live
 * hook row while knowing less about time. A later finite transcript timestamp
 * still wins because it is already present on `authoritative`. */
function preserveKnownTimestamp(
  authoritative: NativeChatMessage,
  evidence: NativeChatMessage
): NativeChatMessage {
  return authoritative.timestamp === null && evidence.timestamp !== null
    ? { ...authoritative, timestamp: evidence.timestamp }
    : authoritative
}

// Why: the tail bubbles form fixed tiers that timestamps alone can't express.
// The streaming preview (null timestamp) must follow real content but sit ahead
// of the optimistic composer echoes, which carry finite `sentAt` timestamps that
// would otherwise sort past it. Rank first, then timestamp within a tier.
function messageSortRank(message: NativeChatMessage): number {
  if (message.id === NATIVE_CHAT_STREAMING_ID) {
    return 1
  }
  if (isPendingMessageId(message.id) || isLaunchPromptMessageId(message.id)) {
    return 2
  }
  return 0
}

// Comparator for fully timestamped tiers and incremental tail checks. Unknown
// timestamps retain this deterministic fallback, but orderMessages deliberately
// preserves provider order whenever a tier contains one.
export function compareMessages(a: NativeChatMessage, b: NativeChatMessage): number {
  const ar = messageSortRank(a)
  const br = messageSortRank(b)
  if (ar !== br) {
    return ar - br
  }
  const at = a.timestamp ?? Number.NEGATIVE_INFINITY
  const bt = b.timestamp ?? Number.NEGATIVE_INFINITY
  if (at !== bt) {
    return at - bt
  }
  if (a.id < b.id) {
    return -1
  }
  if (a.id > b.id) {
    return 1
  }
  return 0
}

/**
 * Order each rendering tier without inventing chronology. When every message
 * in a tier carries a provider timestamp we can sort it. If even one timestamp
 * is unknown, provider document/arrival order is the only truthful ordering
 * signal, so preserve it for that tier.
 */
export function orderMessages(messages: readonly NativeChatMessage[]): NativeChatMessage[] {
  const byRank = new Map<number, NativeChatMessage[]>()
  for (const message of messages) {
    const rank = messageSortRank(message)
    const bucket = byRank.get(rank) ?? []
    bucket.push(message)
    byRank.set(rank, bucket)
  }
  return [...byRank.entries()]
    .sort(([left], [right]) => left - right)
    .flatMap(([, bucket]) =>
      bucket.some((message) => message.timestamp === null)
        ? bucket
        : [...bucket].sort(compareMessages)
    )
}

/**
 * Pure merge of layered conversation sources into a single ordered, deduped
 * `NativeChatSession`. Precedence: transcript > hook > scrape. Dedup happens on
 * message id and on turn key (explicit turnId, else role + normalized text), so
 * the same turn from multiple sources collapses to the highest-priority copy.
 */
export function assembleNativeChatSession(
  input: AssembleNativeChatSessionInput
): NativeChatSession {
  const { sources, sessionId, agent, status, error } = input

  // Process highest priority first so a later, lower-priority duplicate is
  // dropped rather than overwriting. Sort each source before image folding so
  // equal-timestamp companion/prompt rows retain semantic order.
  const ordered: NativeChatMessage[] = [
    ...normalizeImageTranscriptMessages(sortForImageNormalization(sources.transcript ?? [])),
    ...(sources.hook ?? []),
    // Scrape segments carry the same raw `[Image: source: …]` markers (e.g. from
    // scrollback before the transcript loads), so normalize them too.
    ...normalizeImageTranscriptMessages(sortForImageNormalization(sources.scrape ?? []))
  ]

  const byId = new Map<string, NativeChatMessage>()
  const byTurn = new Map<string, NativeChatMessage>()

  for (const message of ordered) {
    mergeOne(byId, byTurn, message)
  }

  const messages = orderMessages(Array.from(byId.values()))

  const derivedStatus: NativeChatSessionStatus = messages.length === 0 ? 'empty' : 'ready'

  return {
    messages,
    status: status ?? derivedStatus,
    sessionId,
    agent,
    ...(error ? { error } : {})
  }
}

type ImageNormalizationUnit = {
  messages: NativeChatMessage[]
  sortKey: NativeChatMessage
}

// Keep only adjacent companion/prompt rows atomic; ranking every companion first
// can cross-fold distinct turns that share a timestamp.
export function sortForImageNormalization(
  messages: readonly NativeChatMessage[]
): readonly NativeChatMessage[] {
  const units: ImageNormalizationUnit[] = []
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!
    const companions: NativeChatMessage[] = []
    let prompt: NativeChatMessage | undefined

    if (isImageSourceUserTurn(message)) {
      let nextIndex = index
      while (
        nextIndex < messages.length &&
        messages[nextIndex]?.source === message.source &&
        isImageSourceUserTurn(messages[nextIndex]!)
      ) {
        companions.push(messages[nextIndex]!)
        nextIndex += 1
      }
      const candidate = messages[nextIndex]
      if (
        candidate?.role === 'user' &&
        candidate.source === message.source &&
        hasImagePromptMarker(candidate)
      ) {
        prompt = candidate
        index = nextIndex
      } else {
        companions.length = 0
      }
    } else {
      const candidate = messages[index + 1]
      if (
        message.role === 'user' &&
        hasImagePromptMarker(message) &&
        candidate?.source === message.source &&
        candidate.timestamp === message.timestamp &&
        isImageSourceUserTurn(candidate)
      ) {
        let nextIndex = index + 1
        while (
          nextIndex < messages.length &&
          messages[nextIndex]?.source === message.source &&
          messages[nextIndex]?.timestamp === message.timestamp &&
          isImageSourceUserTurn(messages[nextIndex]!)
        ) {
          companions.push(messages[nextIndex]!)
          nextIndex += 1
        }
        prompt = message
        index = nextIndex - 1
      }
    }

    const unitMessages = prompt ? [...companions, prompt] : [message]
    units.push({ messages: unitMessages, sortKey: prompt ?? message })
  }

  // Partial times cannot order a replay: sorting its unknown prompt by id can
  // move the final answer before its tools and hide it in the collapsed steps.
  if (units.every((unit) => unit.sortKey.timestamp !== null)) {
    units.sort((a, b) => compareMessages(a.sortKey, b.sortKey))
  }
  const sorted = units.flatMap((unit) => unit.messages)
  return sorted.every((message, index) => message === messages[index]) ? messages : sorted
}

/**
 * The single per-message merge rule, shared by the full rebuild and the
 * incremental assembler so there is exactly one copy of the dedup logic.
 * Dedups by `id`, then by `turnKey` — but the turnKey fallback only merges a
 * candidate against an existing message of a DIFFERENT source (#10): the text
 * fallback exists for cross-source dedup, so two distinct same-source records
 * with identical text must never collapse. The explicit-`turnId` path is
 * cross-source identity and is unaffected (it never collides within a source).
 */
/**
 * Claude writes one assistant message as several JSONL rows that share its message
 * id: the thinking in one row, the answer or a tool call in the next. Treating the
 * later rows as replays dropped the answer whenever a chat was read from the
 * transcript alone. Distinct transcript rows of one id are therefore one message
 * whose blocks arrive in parts; a row whose blocks are already present is a replay.
 */
function continueTranscriptMessage(
  existing: NativeChatMessage,
  incoming: NativeChatMessage
): NativeChatMessage | null {
  if (existing.source !== 'transcript' || incoming.source !== 'transcript') {
    return null
  }
  const known = new Set(existing.blocks.map((block) => JSON.stringify(block)))
  const added = incoming.blocks.filter((block) => !known.has(JSON.stringify(block)))
  if (added.length === 0) {
    return null
  }
  return { ...existing, blocks: [...existing.blocks, ...added] }
}

export function mergeOne(
  byId: Map<string, NativeChatMessage>,
  byTurn: Map<string, NativeChatMessage>,
  message: NativeChatMessage
): void {
  const existingById = byId.get(message.id)
  if (existingById) {
    const continued = continueTranscriptMessage(existingById, message)
    if (continued) {
      replace(byId, byTurn, existingById, continued)
      return
    }
    if (supersedes(message, existingById)) {
      replace(byId, byTurn, existingById, preserveKnownTimestamp(message, existingById))
    } else if (existingById.timestamp === null && message.timestamp !== null) {
      replace(byId, byTurn, existingById, preserveKnownTimestamp(existingById, message))
    }
    return
  }
  const key = turnKey(message)
  const existingByTurn = byTurn.get(key)
  if (existingByTurn) {
    if (message.turnId && existingByTurn.turnId === message.turnId) {
      if (existingByTurn.source === message.source || supersedes(message, existingByTurn)) {
        // Same-source explicit identities are delivery updates/replays, not new
        // turns. Keep the latest frame so streaming replacements converge.
        replace(byId, byTurn, existingByTurn, preserveKnownTimestamp(message, existingByTurn))
      } else if (existingByTurn.timestamp === null && message.timestamp !== null) {
        replace(byId, byTurn, existingByTurn, preserveKnownTimestamp(existingByTurn, message))
      }
      return
    }
    if (existingByTurn.source !== message.source) {
      if (supersedes(message, existingByTurn)) {
        replace(byId, byTurn, existingByTurn, preserveKnownTimestamp(message, existingByTurn))
      } else if (existingByTurn.timestamp === null && message.timestamp !== null) {
        replace(byId, byTurn, existingByTurn, preserveKnownTimestamp(existingByTurn, message))
      }
      return
    }
  }
  // No id match and no cross-source turn match: a distinct record. Indexing it
  // under its turnKey may overwrite a same-source entry that shares the key —
  // that's fine, the turn index only needs one representative per key for the
  // cross-source pass; both distinct records still live in `byId`.
  byId.set(message.id, message)
  byTurn.set(key, message)
}

function replace(
  byId: Map<string, NativeChatMessage>,
  byTurn: Map<string, NativeChatMessage>,
  old: NativeChatMessage,
  next: NativeChatMessage
): void {
  byId.delete(old.id)
  byTurn.delete(turnKey(old))
  byId.set(next.id, next)
  byTurn.set(turnKey(next), next)
}
