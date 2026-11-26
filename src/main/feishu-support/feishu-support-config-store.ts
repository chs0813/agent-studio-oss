import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeSecureFile } from '../../shared/secure-file'
import {
  FeishuSupportConfigSchema,
  type FeishuSupportConfig
} from '../../shared/feishu-support-types'

export type FeishuSecretCipher = {
  available: () => boolean
  encrypt: (plaintext: string) => Buffer
  decrypt: (ciphertext: Buffer) => string
}

const FILE = 'feishu-support-bots.enc'
const PREFIX = 'studio-feishu-support:v1:'

/**
 * The bots and their app secrets, kept together in one OS-encrypted file under the user data
 * directory. Without OS encryption nothing is stored: an app secret never lands in plaintext.
 */
export class FeishuSupportConfigStore {
  private cached: FeishuSupportConfig | null = null

  constructor(
    private readonly directory: string,
    private readonly cipher: FeishuSecretCipher
  ) {}

  get available(): boolean {
    return this.cipher.available()
  }

  read(): FeishuSupportConfig {
    if (this.cached) {
      return this.cached
    }
    const path = this.path()
    if (!existsSync(path) || !this.cipher.available()) {
      return { bots: [] }
    }
    const text = readFileSync(path, 'utf8')
    if (!text.startsWith(PREFIX)) {
      throw new Error('feishu_support_config_unreadable')
    }
    const plaintext = this.cipher.decrypt(Buffer.from(text.slice(PREFIX.length), 'base64'))
    this.cached = FeishuSupportConfigSchema.parse(JSON.parse(plaintext))
    return this.cached
  }

  write(config: FeishuSupportConfig): void {
    if (!this.cipher.available()) {
      throw new Error('feishu_support_encryption_unavailable')
    }
    const parsed = FeishuSupportConfigSchema.parse(config)
    if (parsed.bots.length === 0) {
      rmSync(this.path(), { force: true })
    } else {
      const sealed = this.cipher.encrypt(JSON.stringify(parsed)).toString('base64')
      writeSecureFile(this.path(), `${PREFIX}${sealed}`)
    }
    this.cached = parsed
  }

  private path(): string {
    return join(this.directory, FILE)
  }
}
