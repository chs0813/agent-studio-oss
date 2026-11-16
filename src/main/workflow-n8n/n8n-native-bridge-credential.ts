import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { SecretStore } from '../../shared/secret-store'
import { writeCredentialFileAtomic } from '../integration-credential-file'

const credentialSchema = z
  .object({
    version: z.literal(1),
    encoding: z.enum(['sealed', 'plain']),
    value: z.string().min(1)
  })
  .strict()

/** n8n public credential creation preserves IDs of at most 16 URL-safe characters. */
export function n8nNativeBridgeCredentialId(connectionId: string): string {
  return `S${createHash('sha256').update(connectionId).digest('base64url').slice(0, 15)}`
}

/** Only the native bridge credential; provider and n8n SaaS credentials retain their owners. */
export function readOrCreateN8nBridgeCredential(path: string, secrets: SecretStore): string {
  if (existsSync(path)) {
    try {
      const saved = credentialSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
      const token =
        saved.encoding === 'sealed'
          ? secrets.decryptString(Buffer.from(saved.value, 'base64'))
          : saved.value
      if (!/^[a-f0-9]{64}$/.test(token)) {
        throw new Error('invalid token')
      }
      if (saved.encoding === 'plain' && secrets.isEncryptionAvailable()) {
        writeCredentialFileAtomic(
          path,
          Buffer.from(
            JSON.stringify({
              version: 1,
              encoding: 'sealed',
              value: secrets.encryptString(token).toString('base64')
            })
          )
        )
      }
      return token
    } catch {
      throw new Error('n8n_bridge_credential_unreadable')
    }
  }
  const token = randomBytes(32).toString('hex')
  const sealed = secrets.isEncryptionAvailable()
  const saved = {
    version: 1,
    encoding: sealed ? 'sealed' : 'plain',
    value: sealed ? secrets.encryptString(token).toString('base64') : token
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeCredentialFileAtomic(path, Buffer.from(JSON.stringify(saved)))
  return token
}
