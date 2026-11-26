import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { writeSecureFile } from '../../shared/secure-file'

const PendingSchema = z.object({
  appId: z.string(),
  agentId: z.string(),
  key: z.string(),
  chatId: z.string(),
  messageId: z.string(),
  /** Whoever asked, @-mentioned by the reply in a group. */
  sender: z.object({ openId: z.string(), name: z.string() }).optional()
})
export type FeishuPendingReply = z.infer<typeof PendingSchema>

const StateSchema = z.object({
  /** Per bot app: the groups it has heard from, and their names. */
  chats: z.record(z.string(), z.record(z.string(), z.string().nullable())),
  pending: z.array(PendingSchema),
  /** Per bot app and chat: the people it has heard from (open_id → name), so the Agent can @ them. */
  people: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.string()))).default({})
})
type State = z.infer<typeof StateSchema>

/** Non-secret bookkeeping kept across restarts: known groups and replies still owed to them. */
export class FeishuSupportState {
  private state: State

  constructor(private readonly path: string | null) {
    this.state = { chats: {}, pending: [], people: {} }
    if (path && existsSync(path)) {
      try {
        this.state = StateSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
      } catch {
        // A damaged file loses only bookkeeping; the queue still holds every admitted message.
      }
    }
  }

  chats(appId: string): Readonly<Record<string, string | null>> {
    return this.state.chats[appId] ?? {}
  }

  rememberChat(appId: string, chatId: string, name: string | null): void {
    this.state.chats[appId] = { ...this.state.chats[appId], [chatId]: name }
    this.save()
  }

  people(appId: string, chatId: string): Readonly<Record<string, string>> {
    return this.state.people[appId]?.[chatId] ?? {}
  }

  rememberPerson(appId: string, chatId: string, openId: string, name: string): void {
    if (this.people(appId, chatId)[openId] === name) {
      return
    }
    const chats = this.state.people[appId] ?? {}
    this.state.people[appId] = { ...chats, [chatId]: { ...chats[chatId], [openId]: name } }
    this.save()
  }

  pending(): readonly FeishuPendingReply[] {
    return this.state.pending
  }

  addPending(entry: FeishuPendingReply): void {
    if (!this.state.pending.some((item) => item.key === entry.key)) {
      this.state.pending = [...this.state.pending, entry]
      this.save()
    }
  }

  removePending(key: string): void {
    this.state.pending = this.state.pending.filter((item) => item.key !== key)
    this.save()
  }

  private save(): void {
    if (this.path) {
      writeSecureFile(this.path, JSON.stringify(this.state))
    }
  }
}
