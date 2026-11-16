import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { GlobalSettings } from '../../shared/global-settings-types'
import { getSecretStore } from '../../shared/secret-store'
import {
  N8nEngineConnectSchema,
  N8nEngineSettingsSchema,
  type N8nEngineStatus
} from '../../shared/workflow-n8n-engine-types'
import {
  credentialFileHasContent,
  readStoredCredentialToken,
  writeEncryptedCredential
} from '../integration-credential-file'
import { N8nEngineClient } from './n8n-engine-client'
import { ensureN8nEngineNamespace, readN8nEngineNamespace } from './n8n-engine-namespace'
import { N8nEngineIdentityHistory } from './n8n-engine-identity-history'

export type N8nEngineSettingsStore = {
  getSettings(): GlobalSettings
  updateSettings(input: Partial<GlobalSettings>): void
}

/** Connection configuration uses the existing settings and protected credential owners. */
export class N8nEngineConnection {
  constructor(
    private readonly store: N8nEngineSettingsStore,
    private readonly userDataPath: string,
    private readonly request: typeof fetch = fetch
  ) {}

  status(): N8nEngineStatus {
    const saved = N8nEngineSettingsSchema.safeParse(this.store.getSettings().n8nEngine)
    const settings = saved.success ? saved.data : null
    return {
      settings,
      hasCredential: settings
        ? credentialFileHasContent(this.credentialPath(settings.connectionId))
        : false,
      protectionGap: getSecretStore().describeProtectionGap()
    }
  }

  client(): N8nEngineClient {
    const settings = N8nEngineSettingsSchema.parse(this.store.getSettings().n8nEngine)
    const token = readStoredCredentialToken(
      'n8n',
      readFileSync(this.credentialPath(settings.connectionId))
    )
    if (!token) {
      throw new Error('n8n_engine_credential_missing')
    }
    return new N8nEngineClient(settings.baseUrl, token, this.request)
  }

  async connect(input: unknown): Promise<N8nEngineStatus> {
    const { baseUrl, apiKey } = N8nEngineConnectSchema.parse(input)
    // Probe the documented API before replacing a working connection.
    const client = new N8nEngineClient(baseUrl, apiKey, this.request)
    await client.listWorkflows({ limit: 1 })
    const previous = this.status().settings
    const engineNamespace = await ensureN8nEngineNamespace(client)
    const settings = { baseUrl, connectionId: randomUUID(), engineNamespace }
    mkdirSync(join(this.userDataPath, 'integrations', 'n8n-engine'), {
      recursive: true,
      mode: 0o700
    })
    const history = new N8nEngineIdentityHistory(this.userDataPath)
    if (previous && !previous.engineNamespace) {
      // Resolve the selected legacy service with its own original credential;
      // never attach its epoch to a newly selected service merely by URL.
      const legacyNamespace = await ensureN8nEngineNamespace(this.client())
      history.remember(legacyNamespace, previous.connectionId)
    }
    history.remember(engineNamespace, settings.connectionId)
    const path = this.credentialPath(settings.connectionId)
    writeEncryptedCredential('n8n', path, apiKey)
    try {
      this.store.updateSettings({ n8nEngine: settings })
    } catch (error) {
      rmSync(path, { force: true })
      throw error
    }
    if (previous) {
      rmSync(this.credentialPath(previous.connectionId), { force: true })
    }
    return this.status()
  }

  nativeEngineIdentities(): readonly string[] {
    const settings = this.status().settings
    if (!settings) {
      throw new Error('n8n_engine_unconfigured')
    }
    return settings.engineNamespace
      ? new N8nEngineIdentityHistory(this.userDataPath).identities(settings.engineNamespace)
      : [settings.connectionId]
  }

  async verifiedNativeEngineIdentities(): Promise<readonly string[]> {
    const settings = this.status().settings
    if (!settings) {
      throw new Error('n8n_engine_unconfigured')
    }
    const actual = await readN8nEngineNamespace(this.client())
    if (!settings.engineNamespace || actual !== settings.engineNamespace) {
      throw new Error('n8n_execution_engine_mismatch')
    }
    return this.nativeEngineIdentities()
  }

  disconnect(): N8nEngineStatus {
    const previous = this.status().settings
    this.store.updateSettings({ n8nEngine: undefined })
    if (previous) {
      rmSync(this.credentialPath(previous.connectionId), { force: true })
    }
    return this.status()
  }

  private credentialPath(id: string): string {
    return join(this.userDataPath, 'integrations', 'n8n-engine', `${id}.credential`)
  }
}
