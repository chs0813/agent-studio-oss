import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { RuntimeListParams, RuntimeSessionItem } from '../../shared/session-runtime-types'
import { antigravityAcpHome } from '../antigravity-acp/antigravity-acp-install'
import { listAntigravityCliSessions } from './antigravity-cli-sessions'

const metaSchema = z.object({ cwd: z.string().optional() })

/**
 * Sessions of the Antigravity ACP runtime (`agy acp` or the downloaded server), from its
 * conversation store, followed by the
 * conversations made in Antigravity's own app or `agy` CLI. That store cannot be loaded by the
 * server, so those rows are read-only history (`transport: 'cli'`).
 */
export async function listAntigravityRuntimeSessions(
  params: RuntimeListParams,
  home = antigravityAcpHome(),
  cliHome?: string
): Promise<RuntimeSessionItem[]> {
  const root = join(home, 'conversations')
  const [acp, cli] = await Promise.all([
    listAcpSessions(params, root),
    listAntigravityCliSessions(params, { acpHome: home, ...(cliHome ? { cliHome } : {}) })
  ])
  return [...acp, ...cli]
    .sort((a, b) => String(b.modified_at).localeCompare(String(a.modified_at)))
    .slice(0, params.limit ?? 100)
}

async function listAcpSessions(
  params: RuntimeListParams,
  root: string
): Promise<RuntimeSessionItem[]> {
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return []
  }
  const sessions = await Promise.all(
    names
      .filter((name) => name.endsWith('.db'))
      .map(async (name): Promise<RuntimeSessionItem | null> => {
        const sessionId = name.slice(0, -'.db'.length)
        try {
          const db = await stat(join(root, name))
          // `agy acp` writes no .meta beside a conversation; the server does.
          const raw = await readFile(join(root, `${sessionId}.meta`), 'utf8').catch(() => '{}')
          const meta = metaSchema.safeParse(JSON.parse(raw))
          return {
            session_id: sessionId,
            cwd: meta.success ? (meta.data.cwd ?? null) : null,
            transport: 'acp',
            created_at: db.birthtime.toISOString(),
            modified_at: db.mtime.toISOString()
          }
        } catch {
          return null
        }
      })
  )
  return sessions
    .filter((session): session is RuntimeSessionItem => session !== null)
    .sort((a, b) => String(b.modified_at).localeCompare(String(a.modified_at)))
    .slice(0, params.limit ?? 100)
}
