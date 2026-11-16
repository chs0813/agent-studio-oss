import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { WorkBuddyNativeExpert } from './workbuddy-expert-launch'

/** Original SDK worker authentication and volatile Expert activation; never model credentials. */
export class WorkBuddyExpertSession {
  readonly password = randomBytes(32).toString('base64url')
  private port = 0

  constructor(
    private readonly expert: WorkBuddyNativeExpert,
    private readonly request: typeof fetch = fetch
  ) {}

  async prepare(): Promise<number> {
    await access(join(this.expert.pluginDir, '.codebuddy-plugin', 'plugin.json'))
    await access(join(this.expert.pluginDir, 'agents', `${this.expert.agentName}.md`))
    const listener = createServer()
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(0, '127.0.0.1', resolve)
    })
    const address = listener.address()
    if (!address || typeof address === 'string') {
      listener.close()
      throw new Error('workbuddy_expert_worker_unavailable')
    }
    this.port = address.port
    await new Promise<void>((resolve, reject) =>
      listener.close((error) => (error ? reject(error) : resolve()))
    )
    return this.port
  }

  async activate(): Promise<void> {
    const login = await this.post('/auth/login', { password: this.password })
    const { token } = z.object({ token: z.string().min(1) }).parse(await login.json())
    const marketplaceDir = dirname(dirname(this.expert.pluginDir))
    const marketplace = this.expert.marketplace
    await this.post('/plugins/marketplaces', { source: marketplaceDir, name: marketplace }, token)
    await this.post(
      '/plugins/switch',
      {
        persist: false,
        enable: this.expert.pluginId,
        agentName: this.expert.agentName,
        sourcePluginId: this.expert.pluginId
      },
      token
    )
  }

  private async post(path: string, body: unknown, token?: string): Promise<Response> {
    const response = await this.request(`http://127.0.0.1:${this.port}/api/v1${path}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'content-type': 'application/json',
        'x-codebuddy-request': '1',
        ...(token ? { authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(body)
    })
    if (!response.ok) {
      throw new Error(`workbuddy_expert_activation_failed:${response.status}`)
    }
    return response
  }
}
