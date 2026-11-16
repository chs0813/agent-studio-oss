import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { ConversationArchiveUpdate } from '../../shared/conversation-archive'

const FileSchema = z.object({ version: z.literal(1), keys: z.array(z.string()) })

/**
 * The main-owned set of archived conversation keys. Every window reads the same set, and it
 * survives a cleared renderer cache, which the earlier browser-storage copy did not.
 */
export class ConversationArchiveStore {
  private keys: Set<string> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly filePath: string) {}

  async list(): Promise<string[]> {
    return [...(await this.load())]
  }

  /** Returns whether the set changed, so callers only announce real changes. */
  async update(update: ConversationArchiveUpdate): Promise<boolean> {
    const keys = await this.load()
    const before = keys.size
    let changed = false
    for (const key of update.keys) {
      if (update.archived ? !keys.has(key) : keys.has(key)) {
        changed = true
      }
      if (update.archived) {
        keys.add(key)
      } else {
        keys.delete(key)
      }
    }
    if (changed || keys.size !== before) {
      await this.persist(keys)
    }
    return changed
  }

  private async load(): Promise<Set<string>> {
    if (this.keys) {
      return this.keys
    }
    let loaded: string[] = []
    try {
      const parsed = FileSchema.safeParse(JSON.parse(await readFile(this.filePath, 'utf8')))
      loaded = parsed.success ? parsed.data.keys : []
    } catch {
      // A missing or unreadable file is an empty archive; the next change rewrites it.
    }
    this.keys ??= new Set(loaded)
    return this.keys
  }

  private persist(keys: ReadonlySet<string>): Promise<void> {
    const body = JSON.stringify({ version: 1, keys: [...keys] })
    // Why chained: two quick changes must reach the disk in the order they were made.
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        await mkdir(dirname(this.filePath), { recursive: true })
        const temporary = `${this.filePath}.${process.pid}.tmp`
        await writeFile(temporary, body, 'utf8')
        await rename(temporary, this.filePath)
      })
    return this.writing
  }
}
