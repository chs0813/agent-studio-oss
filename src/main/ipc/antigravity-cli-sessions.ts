import { copyFile, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { hasUnsafeProviderSessionIdChars } from '../../shared/agent-session-resume'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { RuntimeListParams, RuntimeSessionItem } from '../../shared/session-runtime-types'
import { antigravityAcpHome } from '../antigravity-acp/antigravity-acp-install'

/**
 * Conversations made in Antigravity's own app or `agy` CLI. They live in a store the ACP server
 * does not scan, so until one is continued Studio shows it from the transcript Antigravity
 * writes beside it. Sending a message adopts it: the database is copied into the ACP store and
 * the server loads the copy. This never writes to the native store.
 */
export function antigravityCliHome(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.GEMINI_HOME ?? join(env.HOME ?? homedir(), '.gemini'), 'antigravity')
}

const stepSchema = z.object({
  type: z.string().optional(),
  created_at: z.string().optional(),
  content: z.string().optional()
})

const USER_REQUEST = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/

function transcriptPath(cliHome: string, sessionId: string): string {
  return join(cliHome, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl')
}

function isSafeSessionId(sessionId: string): boolean {
  return (
    sessionId.length > 0 && !/[\\/]/.test(sessionId) && !hasUnsafeProviderSessionIdChars(sessionId)
  )
}

function userText(content: string): string {
  return (USER_REQUEST.exec(content)?.[1] ?? content).trim()
}

async function hasAcpConversation(acpHome: string, sessionId: string): Promise<boolean> {
  try {
    return (await stat(join(acpHome, 'conversations', `${sessionId}.db`))).isFile()
  } catch {
    return false
  }
}

type CliOptions = { cliHome?: string; acpHome: string }

function parseSteps(raw: string): z.infer<typeof stepSchema>[] {
  const steps: z.infer<typeof stepSchema>[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) {
      continue
    }
    try {
      const parsed = stepSchema.safeParse(JSON.parse(line))
      if (parsed.success) {
        steps.push(parsed.data)
      }
    } catch {
      // A line still being written is not part of the conversation yet.
    }
  }
  return steps
}

/** True when the conversation exists only in Antigravity's own store, so it cannot take a turn. */
export async function isAntigravityCliOnlySession(
  sessionId: string,
  options: CliOptions = { acpHome: antigravityAcpHome() }
): Promise<boolean> {
  if (!isSafeSessionId(sessionId) || (await hasAcpConversation(options.acpHome, sessionId))) {
    return false
  }
  try {
    return (await stat(transcriptPath(options.cliHome ?? antigravityCliHome(), sessionId))).isFile()
  } catch {
    return false
  }
}

/**
 * Hands a native-store conversation to the ACP server by copying its database into the ACP
 * store, where `session/load` replays it and later turns continue it. The native store is only
 * read, never written, so the original conversation stays as it was; after the copy the two
 * evolve separately. Returns false when there is no native database to copy.
 */
export async function adoptAntigravityCliConversation(
  sessionId: string,
  options: CliOptions = { acpHome: antigravityAcpHome() }
): Promise<boolean> {
  if (!isSafeSessionId(sessionId)) {
    return false
  }
  if (await hasAcpConversation(options.acpHome, sessionId)) {
    return true
  }
  const source = join(options.cliHome ?? antigravityCliHome(), 'conversations', `${sessionId}.db`)
  const targetDir = join(options.acpHome, 'conversations')
  const target = join(targetDir, `${sessionId}.db`)
  const staging = `${target}.studio-adopt`
  try {
    await mkdir(targetDir, { recursive: true })
    await copyFile(source, staging)
    // Why: the server lists a conversation as soon as its .db exists, so it must appear whole.
    await rename(staging, target)
    return true
  } catch {
    await rm(staging, { force: true })
    return false
  }
}

/** The read-only transcript of a CLI conversation, or null when the ACP server owns the session. */
export async function readAntigravityCliHistory(
  sessionId: string,
  options: CliOptions
): Promise<NativeChatMessage[] | null> {
  if (!isSafeSessionId(sessionId) || (await hasAcpConversation(options.acpHome, sessionId))) {
    return null
  }
  let raw: string
  try {
    raw = await readFile(transcriptPath(options.cliHome ?? antigravityCliHome(), sessionId), 'utf8')
  } catch {
    return null
  }
  const messages: NativeChatMessage[] = []
  parseSteps(raw).forEach((step, index) => {
    const text = step.content?.trim()
    if (!text || (step.type !== 'USER_INPUT' && step.type !== 'PLANNER_RESPONSE')) {
      return
    }
    const user = step.type === 'USER_INPUT'
    const timestamp = step.created_at ? Date.parse(step.created_at) : Number.NaN
    messages.push({
      id: `antigravity-cli:${sessionId}:${index}`,
      role: user ? 'user' : 'assistant',
      blocks: [{ type: 'text', text: user ? userText(text) : text }],
      timestamp: Number.isNaN(timestamp) ? null : timestamp,
      source: 'transcript'
    })
  })
  return messages
}

/** CLI conversations the ACP server does not already list, newest first. */
export async function listAntigravityCliSessions(
  params: RuntimeListParams,
  options: CliOptions
): Promise<RuntimeSessionItem[]> {
  const cliHome = options.cliHome ?? antigravityCliHome()
  let ids: string[]
  try {
    ids = await readdir(join(cliHome, 'brain'))
  } catch {
    return []
  }
  const rows = await Promise.all(
    ids.filter(isSafeSessionId).map(async (sessionId): Promise<RuntimeSessionItem | null> => {
      if (await hasAcpConversation(options.acpHome, sessionId)) {
        return null
      }
      try {
        const file = transcriptPath(cliHome, sessionId)
        const [raw, info] = await Promise.all([readFile(file, 'utf8'), stat(file)])
        const steps = parseSteps(raw)
        const first = steps.find((step) => step.type === 'USER_INPUT' && step.content)
        const title = first?.content ? userText(first.content).split('\n')[0]?.slice(0, 80) : null
        return {
          session_id: sessionId,
          title: title || null,
          cwd: null,
          transport: 'cli',
          status: 'history_only',
          message_count: steps.filter((step) => step.type === 'USER_INPUT').length,
          created_at: first?.created_at ?? info.birthtime.toISOString(),
          modified_at: info.mtime.toISOString()
        }
      } catch {
        return null
      }
    })
  )
  return rows
    .filter((row): row is RuntimeSessionItem => row !== null)
    .sort((a, b) => String(b.modified_at).localeCompare(String(a.modified_at)))
    .slice(0, params.limit ?? 100)
}
