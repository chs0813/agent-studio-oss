import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawnProcess } from '../../shared/child-process/run-process'
import {
  ANTIGRAVITY_ACP_VERSION,
  antigravityAcpArtifact,
  type AntigravityAcpArtifact
} from './antigravity-acp-release'
import { antigravityGeminiRoot, antigravityNativeAcp } from './antigravity-native-acp'

/** Written last, so a half-extracted directory never counts as installed. */
const VERIFIED_MARKER = '.studio-verified'

export type AntigravityAcpFetch = (url: string) => Promise<Response>

export function antigravityAcpRoot(userData: string): string {
  return join(userData, 'agent-runtimes', 'antigravity-acp', ANTIGRAVITY_ACP_VERSION)
}

/** Where the downloaded server keeps its login and conversations; it honours `GEMINI_HOME`. */
export function antigravityServerHome(env: NodeJS.ProcessEnv = process.env): string {
  return join(antigravityGeminiRoot(env), 'antigravity-acp')
}

/**
 * The conversation store of the runtime Studio chats through: `agy`'s own when its ACP mode is
 * available, otherwise the downloaded server's.
 */
export function antigravityAcpHome(env: NodeJS.ProcessEnv = process.env): string {
  return antigravityNativeAcp(env)?.home ?? antigravityServerHome(env)
}

export type AntigravityAcpLaunch = { program: string; args: string[] }

/** The verified server for this platform, or null when it is not installed. */
export async function resolveAntigravityAcpLaunch(
  userData: string,
  artifact: AntigravityAcpArtifact | null = antigravityAcpArtifact()
): Promise<AntigravityAcpLaunch | null> {
  if (!artifact) {
    return null
  }
  const root = antigravityAcpRoot(userData)
  try {
    await access(join(root, VERIFIED_MARKER))
    return { program: join(root, artifact.command), args: artifact.args }
  } catch {
    return null
  }
}

/** The auth method the server stored at its last sign-in, or null. */
export async function readAntigravityAcpAuth(
  home = antigravityServerHome()
): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || !('auth' in parsed)) {
      return null
    }
    const auth = parsed.auth
    if (typeof auth !== 'object' || auth === null || !('type' in auth)) {
      return null
    }
    return typeof auth.type === 'string' ? auth.type : null
  } catch {
    return null
  }
}

/** Download, check the pinned SHA-256, extract, then mark the release verified. */
export async function installAntigravityAcp(
  userData: string,
  fetchArchive: AntigravityAcpFetch,
  artifact: AntigravityAcpArtifact | null = antigravityAcpArtifact()
): Promise<AntigravityAcpLaunch> {
  if (!artifact) {
    throw new Error('antigravity_acp_platform_unsupported')
  }
  const root = antigravityAcpRoot(userData)
  const staging = `${root}.partial`
  await rm(staging, { recursive: true, force: true })
  await mkdir(join(staging, 'files'), { recursive: true })
  try {
    const archive = join(staging, 'server.zip')
    const digest = await downloadWithDigest(fetchArchive, artifact.url, archive)
    if (digest !== artifact.sha256) {
      throw new Error('antigravity_acp_checksum_mismatch')
    }
    await extractZip(archive, join(staging, 'files'))
    await writeFile(join(staging, 'files', VERIFIED_MARKER), `${artifact.sha256}\n`)
    await rm(root, { recursive: true, force: true })
    await rename(join(staging, 'files'), root)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return { program: join(root, artifact.command), args: artifact.args }
}

async function downloadWithDigest(
  fetchArchive: AntigravityAcpFetch,
  url: string,
  target: string
): Promise<string> {
  const response = await fetchArchive(url)
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`antigravity_acp_download_failed:${response.status}`)
  }
  const hash = createHash('sha256')
  const reader = response.body.getReader()
  const source = Readable.from(
    (async function* () {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          return
        }
        hash.update(value)
        yield value
      }
    })()
  )
  await pipeline(source, createWriteStream(target))
  return hash.digest('hex')
}

function extractZip(archive: string, into: string): Promise<void> {
  // Windows 10+ ships bsdtar as tar.exe, which reads zip; elsewhere unzip keeps the exec bits.
  const [program, args] =
    process.platform === 'win32'
      ? ['tar.exe', ['-xf', archive, '-C', into]]
      : ['unzip', ['-q', '-o', archive, '-d', into]]
  return new Promise((resolve, reject) => {
    const child = spawnProcess({ program, args, stdio: 'ignore' })
    child.once('error', reject)
    child.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`antigravity_acp_extract_failed:${code}`))
    )
  })
}

/** Synchronous form for session launch, which must not race an install that is still writing. */
export function resolveAntigravityAcpLaunchSync(
  userData: string,
  artifact: AntigravityAcpArtifact | null = antigravityAcpArtifact()
): AntigravityAcpLaunch | null {
  const root = antigravityAcpRoot(userData)
  if (!artifact || !existsSync(join(root, VERIFIED_MARKER))) {
    return null
  }
  return { program: join(root, artifact.command), args: artifact.args }
}
