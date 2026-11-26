import { runProcessSync } from '../../shared/child-process/run-process'
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Antigravity's own CLI (`agy`) speaks ACP itself (`agy acp`) and offers every model the
 * person's plan includes. The separate ACP server Studio can download offers only the free-tier
 * list (Gemini Flash) for the same login, so the CLI is preferred whenever it is installed and
 * new enough; the downloaded server stays the fallback.
 */
export const ANTIGRAVITY_NATIVE_ACP_MIN_VERSION = [1, 5, 0] as const

export function antigravityGeminiRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.GEMINI_HOME ?? join(env.HOME ?? homedir(), '.gemini')
}

/** Where `agy` keeps its login and conversations, and so where `agy acp` sessions live. */
export function antigravityNativeCliHome(env: NodeJS.ProcessEnv = process.env): string {
  return join(antigravityGeminiRoot(env), 'antigravity-cli')
}

export function antigravityCliPath(): string | null {
  const candidates = [
    join(homedir(), '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy'
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

export function supportsNativeAcp(version: string): boolean {
  const parts = /(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number)
  if (!parts) {
    return false
  }
  for (const [index, minimum] of ANTIGRAVITY_NATIVE_ACP_MIN_VERSION.entries()) {
    const part = parts[index] ?? 0
    if (part !== minimum) {
      return part > minimum
    }
  }
  return true
}

const versionCache = new Map<string, boolean>()

function cliSupportsAcp(program: string): boolean {
  let key: string
  try {
    key = `${program}:${statSync(program).mtimeMs}`
  } catch {
    return false
  }
  const cached = versionCache.get(key)
  if (cached !== undefined) {
    return cached
  }
  let supported = false
  try {
    const result = runProcessSync({ program, args: ['--version'], timeoutMs: 10_000 })
    supported = result.code === 0 && supportsNativeAcp(result.stdout)
  } catch {
    supported = false
  }
  versionCache.set(key, supported)
  return supported
}

export type AntigravityNativeAcp = { program: string; args: string[]; home: string }

/** The installed `agy` in ACP mode, or null when it is missing or too old to speak ACP. */
export function antigravityNativeAcp(
  env: NodeJS.ProcessEnv = process.env,
  cliPath: () => string | null = antigravityCliPath,
  supports: (program: string) => boolean = cliSupportsAcp
): AntigravityNativeAcp | null {
  const program = cliPath()
  return program && supports(program)
    ? { program, args: ['acp'], home: antigravityNativeCliHome(env) }
    : null
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Brings the conversations Studio held in the downloaded server's store into the CLI's store,
 * so Agents keep their history and continue it on the full model list. Only conversations the
 * CLI does not have are copied; the server's store is left as it was.
 */
export async function moveServerConversationsToNativeCli(
  serverHome: string,
  nativeHome: string
): Promise<number> {
  const from = join(serverHome, 'conversations')
  const to = join(nativeHome, 'conversations')
  let names: string[]
  try {
    names = await readdir(from)
  } catch {
    return 0
  }
  await mkdir(to, { recursive: true })
  let moved = 0
  for (const name of names.filter((entry) => entry.endsWith('.db'))) {
    const id = name.slice(0, -'.db'.length)
    if (await isFile(join(to, name))) {
      continue
    }
    try {
      for (const suffix of ['.meta', '.db-wal']) {
        if (await isFile(join(from, `${id}${suffix}`))) {
          await copyFile(join(from, `${id}${suffix}`), join(to, `${id}${suffix}`))
        }
      }
      // The CLI lists a conversation once its .db exists, so the .db lands whole and last.
      await copyFile(join(from, name), join(to, `${name}.studio-move`))
      await rename(join(to, `${name}.studio-move`), join(to, name))
      moved += 1
    } catch {
      await rm(join(to, `${name}.studio-move`), { force: true })
    }
  }
  return moved
}
