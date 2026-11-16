import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { writeCredentialFileAtomic } from '../integration-credential-file'

const historySchema = z.record(z.string(), z.array(z.string().uuid()).max(4096))

/** Stores only verified namespace aliases, never API keys or rewritten task identities. */
export class N8nEngineIdentityHistory {
  private readonly path: string
  constructor(userDataPath: string) {
    this.path = join(userDataPath, 'integrations', 'n8n-engine', 'identity-history.json')
  }

  private read() {
    return existsSync(this.path)
      ? historySchema.parse(JSON.parse(readFileSync(this.path, 'utf8')))
      : historySchema.parse({})
  }

  identities(namespace: string): readonly string[] {
    return [namespace, ...(this.read()[namespace] ?? [])]
  }

  remember(namespace: string, connectionId: string): void {
    const history = this.read()
    const aliases = history[namespace] ?? []
    if (aliases.includes(connectionId)) {
      return
    }
    history[namespace] = [...aliases, connectionId]
    writeCredentialFileAtomic(this.path, Buffer.from(JSON.stringify(historySchema.parse(history))))
  }
}
