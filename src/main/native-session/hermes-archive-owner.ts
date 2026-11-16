import { z } from 'zod'
import { signalProcessTree } from '../../shared/child-process/process-tree-termination'
import { HermesGatewayConnection } from './hermes-gateway-connection'
import type { HermesGatewayOptions } from './hermes-gateway-options'
import { spawnNativeSessionProcess } from './native-session-process'

const resultSchema = z.object({ ok: z.literal(true), archived: z.boolean() })

export async function requestHermesSessionArchive(
  endpoint: { port: number; token: string },
  sessionId: string,
  archived: boolean,
  profile: string | null,
  request: typeof fetch = fetch
): Promise<void> {
  const response = await request(
    `http://127.0.0.1:${endpoint.port}/api/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${endpoint.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived, ...(profile ? { profile } : {}) }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000)
    }
  )
  if (!response.ok) {
    throw new Error(`Hermes archive request failed (${response.status})`)
  }
  const result = resultSchema.parse(await response.json())
  if (result.archived !== archived) {
    throw new Error('native_archive_readback_mismatch')
  }
}

/** Uses the original serve/auth lifecycle without resuming or prompting a session. */
export class HermesArchiveOwner extends HermesGatewayConnection {
  constructor(options: HermesGatewayOptions = {}) {
    super({
      ...options,
      spawnProcess:
        options.spawnProcess ??
        ((command, args, spawnOptions) =>
          spawnNativeSessionProcess(command, args, {
            ...spawnOptions,
            // POSIX tree termination requires an owner group; Windows uses the PID tree.
            detached: process.platform !== 'win32'
          }))
    })
  }

  async setSessionArchived(sessionId: string, archived: boolean): Promise<void> {
    await this.ensureConnected()
    if (!this.historyEndpoint) {
      throw new Error('native_archive_host_unavailable')
    }
    await requestHermesSessionArchive(
      this.historyEndpoint,
      sessionId,
      archived,
      this.options.profile ?? null
    )
  }

  override async close(): Promise<void> {
    const child = this.child
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      await super.close()
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let onClose = () => {}
    const closed = new Promise<void>((resolve, reject) => {
      onClose = resolve
      child.once('close', onClose)
      timer = setTimeout(() => reject(new Error('hermes_process_exit_unverifiable')), 10_000)
    })
    try {
      this.child = null
      await super.close()
      await Promise.all([signalProcessTree(child, 'SIGTERM'), closed])
    } catch (error) {
      this.child = child
      throw error
    } finally {
      clearTimeout(timer)
      child.removeListener('close', onClose)
    }
  }
}
