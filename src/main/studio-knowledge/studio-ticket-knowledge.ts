import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import type { EvolveCommandClient } from './evolve-command-client'

const RETRY_MS = 10 * 60_000
const ingestResult = z.object({ id: z.string().min(1), path: z.string().min(1) }).passthrough()

type Client = Pick<EvolveCommandClient, 'ingest' | 'registerOutcome'>

/** The vault folder name Evolve writes into, read from its own config; null when unknown. */
export async function readEvolveVaultName(runtimeRoot: string): Promise<string | null> {
  try {
    const text = await readFile(join(runtimeRoot, 'config', 'evolve.toml'), 'utf8')
    const vault = /^\s*vault\s*=\s*"([^"]+)"/m.exec(text)?.[1]
    return vault ? basename(vault.replace(/[\\/]+$/, '')) : null
  } catch {
    return null
  }
}

export function obsidianLink(vault: string, path: string): string {
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path.replace(/\.md$/, ''))}`
}

function receipt(ticket: StudioTicket): string {
  return [
    `# ${ticket.title}`,
    '',
    `- 工单：${ticket.ticketId}`,
    `- 部门：${ticket.department}`,
    `- 负责人：${ticket.dispatch?.leadAgentId ?? '未知'}`,
    `- 验收时间：${ticket.updatedAt}`,
    '',
    '## 目标',
    ticket.goal,
    '',
    '## 验收标准',
    ticket.acceptance,
    '',
    '## 交付报告',
    ticket.report ?? ''
  ].join('\n')
}

/**
 * When a work ticket is accepted, its delivery report goes into the shared knowledge layer:
 * Evolve stores it as a source note (searchable, distilled by Evolve's own review) and registers
 * the outcome with a link; the ticket keeps that link. Studio keeps no knowledge copy, and a
 * failed hand-off is recorded and retried on the next change, never reported as done.
 */
export class StudioTicketKnowledge {
  private readonly inFlight = new Set<string>()
  private readonly failedAt = new Map<string, number>()
  private unsubscribe: (() => void) | null = null

  constructor(
    private readonly deps: {
      store: Pick<StudioTicketStore, 'list' | 'get' | 'update' | 'subscribe'>
      events: Pick<StudioRuntimeEventStore, 'append'>
      client: Client
      receiptsDir: string
      vaultName: () => Promise<string | null>
      /** Only tickets accepted from this moment on; earlier ones are not back-filled. */
      since: string
      now?: () => Date
    }
  ) {}

  start(): void {
    this.unsubscribe ??= this.deps.store.subscribe(() => void this.reconcile())
    void this.reconcile()
  }

  close(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  async reconcile(): Promise<void> {
    const due = this.deps.store
      .list()
      .filter(
        (ticket) =>
          ticket.kind === 'work' &&
          ticket.status === 'accepted' &&
          !!ticket.report &&
          (!ticket.knowledge || !ticket.knowledge.outcomeRegistered) &&
          ticket.updatedAt >= this.deps.since &&
          !this.inFlight.has(ticket.ticketId) &&
          this.now() - (this.failedAt.get(ticket.ticketId) ?? 0) >= RETRY_MS
      )
    for (const ticket of due) {
      await this.handOff(ticket)
    }
  }

  private now(): number {
    return (this.deps.now?.() ?? new Date()).getTime()
  }

  async handOff(ticket: StudioTicket): Promise<StudioTicket | null> {
    this.inFlight.add(ticket.ticketId)
    const objectId = `ticket-knowledge:${ticket.ticketId}`
    const mark = (state: string, reason: string) => {
      if (state !== 'forwarded') {
        this.failedAt.set(ticket.ticketId, this.now())
      }
      this.deps.events.append({
        kind: 'delivery',
        objectId,
        ticketId: ticket.ticketId,
        agentId: ticket.dispatch?.leadAgentId ?? null,
        state,
        reason,
        level: state === 'forwarded' ? 'info' : 'warn'
      })
    }
    try {
      const stored = ticket.knowledge
      if (stored && !stored.outcomeRegistered) {
        // The note is already in Evolve; only the outcome registration is retried.
        const outcome = await this.deps.client.registerOutcome({
          task_id: ticket.ticketId,
          title: ticket.title,
          project: ticket.department,
          link: stored.link
        })
        const retried = this.deps.store.update(ticket.ticketId, (current) =>
          current.knowledge
            ? { ...current, knowledge: { ...current.knowledge, outcomeRegistered: outcome.ok } }
            : current
        )
        mark(
          outcome.ok ? 'forwarded' : 'unknown',
          outcome.ok ? 'evolve_accepted' : 'evolve_outcome_failed'
        )
        return retried
      }
      const vault = await this.deps.vaultName()
      if (!vault) {
        mark('unknown', 'evolve_vault_unknown')
        return null
      }
      await mkdir(this.deps.receiptsDir, { recursive: true })
      const name = `${ticket.ticketId}-${createHash('sha256')
        .update(ticket.report ?? '')
        .digest('hex')
        .slice(0, 8)}.md`
      const file = join(this.deps.receiptsDir, name)
      await writeFile(file, receipt(ticket), 'utf8')
      const ingested = await this.deps.client.ingest({
        path: file,
        note: `Studio 工单交付：${ticket.title}（${ticket.ticketId}，${ticket.department}）`,
        scope: 'global',
        source_system: 'studio',
        ...(ticket.dispatch?.leadAgentId ? { source_agent: ticket.dispatch.leadAgentId } : {})
      })
      const source = ingested.ok ? ingestResult.safeParse(ingested.result) : null
      if (!source?.success) {
        mark('unknown', ingested.ok ? 'evolve_invalid' : `evolve_${ingested.error.code}`)
        return null
      }
      const link = obsidianLink(vault, source.data.path)
      const outcome = await this.deps.client.registerOutcome({
        task_id: ticket.ticketId,
        title: ticket.title,
        project: ticket.department,
        link
      })
      const updated = this.deps.store.update(ticket.ticketId, (current) => ({
        ...current,
        knowledge: {
          sourceId: source.data.id,
          path: source.data.path,
          link,
          outcomeRegistered: outcome.ok,
          at: new Date(this.now()).toISOString()
        }
      }))
      mark(
        outcome.ok ? 'forwarded' : 'unknown',
        outcome.ok ? 'evolve_accepted' : 'evolve_outcome_failed'
      )
      return updated
    } catch {
      mark('unknown', 'evolve_handoff_uncertain')
      return null
    } finally {
      this.inFlight.delete(ticket.ticketId)
    }
  }
}
