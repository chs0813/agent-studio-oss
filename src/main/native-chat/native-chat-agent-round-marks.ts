import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-environment'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { writeFileAtomically } from '../codex-accounts/fs-utils'

/**
 * Why: an agent that answered, then woke on its own background task and worked again, shows two
 * rounds in a live chat, but no system's history keeps that boundary: ACP session/load replays
 * only prompts and output (OpenCode drops its idle and wake records), so a reopened chat folded
 * the first answer away as a step. Studio records the answer that closed each round when the
 * agent resumes, and marks the row after it whenever that session's history is read again.
 *
 * Only a fingerprint of the answer's tail is kept, never the text itself.
 */

const MAX_MARKS_PER_SESSION = 200
const MAX_SESSIONS = 500
const TAIL_CHARS = 160
const MIN_ANSWER_CHARS = 8

type MarkFile = { version: 1; sessions: Record<string, { updatedAt: number; marks: string[] }> }

let pathOverride: string | null = null

/** Tests point the store at a temporary file. */
export function setAgentRoundMarksPathForTests(path: string | null): void {
  pathOverride = path
}

function storePath(): string | null {
  if (pathOverride) {
    return pathOverride
  }
  if (!hasAppEnvironment()) {
    return null
  }
  return join(getAppEnvironment().getPath('userData'), 'native-chat', 'agent-round-marks.json')
}

function sessionKey(agent: string, sessionId: string): string {
  return `${agent}:${sessionId}`
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Fingerprint of an answer's tail; null when the answer is too short to match safely. */
function fingerprint(text: string): string | null {
  const words = normalize(text)
  if (words.length < MIN_ANSWER_CHARS) {
    return null
  }
  return createHash('sha256').update(words.slice(-TAIL_CHARS)).digest('hex').slice(0, 32)
}

function messageText(message: NativeChatMessage): string {
  return message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
}

/** Every history read consults the store, so it is parsed again only when the file changes.
 *  The returned store is shared; callers must not mutate it. */
let cached: { path: string; mtimeMs: number; store: MarkFile } | null = null

function readStore(path: string): MarkFile {
  try {
    const { mtimeMs } = statSync(path)
    if (cached?.path === path && cached.mtimeMs === mtimeMs) {
      return cached.store
    }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as MarkFile
    if (parsed?.version === 1 && parsed.sessions && typeof parsed.sessions === 'object') {
      cached = { path, mtimeMs, store: parsed }
      return parsed
    }
  } catch {
    // Missing or unreadable: start over; marks only improve how history folds.
  }
  return { version: 1, sessions: {} }
}

/** The agent resumed on its own after a turn that ended with `answer`. */
export function recordAgentRoundBoundary(
  agent: string,
  sessionId: string | undefined,
  answer: string
): void {
  const mark = fingerprint(answer)
  const path = storePath()
  if (!mark || !sessionId || !path) {
    return
  }
  try {
    const store: MarkFile = { version: 1, sessions: { ...readStore(path).sessions } }
    const key = sessionKey(agent, sessionId)
    const marks = (store.sessions[key]?.marks ?? []).filter((entry) => entry !== mark)
    marks.push(mark)
    store.sessions[key] = { updatedAt: Date.now(), marks: marks.slice(-MAX_MARKS_PER_SESSION) }
    const keys = Object.keys(store.sessions)
    if (keys.length > MAX_SESSIONS) {
      keys
        .sort((left, right) => store.sessions[left].updatedAt - store.sessions[right].updatedAt)
        .slice(0, keys.length - MAX_SESSIONS)
        .forEach((stale) => delete store.sessions[stale])
    }
    mkdirSync(dirname(path), { recursive: true })
    writeFileAtomically(path, JSON.stringify(store))
    cached = { path, mtimeMs: statSync(path).mtimeMs, store }
  } catch {
    // Best effort: a lost mark only folds that answer as a step again.
  }
}

/**
 * Marks the first row after each recorded closing answer as the start of an agent round.
 * Rows that already carry the mark, and answers followed by a prompt, are left as they are.
 */
export function applyAgentRoundMarks(
  agent: string,
  sessionId: string,
  messages: NativeChatMessage[]
): NativeChatMessage[] {
  const path = storePath()
  if (!path || messages.length < 2) {
    return messages
  }
  const marks = new Set(readStore(path).sessions[sessionKey(agent, sessionId)]?.marks ?? [])
  if (marks.size === 0) {
    return messages
  }
  let changed = false
  const marked = messages.map((message, index) => {
    const previous = messages[index - 1]
    if (
      !previous ||
      previous.role !== 'assistant' ||
      message.role === 'user' ||
      message.agentRoundStart
    ) {
      return message
    }
    const mark = fingerprint(messageText(previous))
    if (!mark || !marks.has(mark)) {
      return message
    }
    changed = true
    return { ...message, agentRoundStart: true as const }
  })
  return changed ? marked : messages
}
