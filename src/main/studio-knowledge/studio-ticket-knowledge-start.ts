import { homedir } from 'node:os'
import { join } from 'node:path'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { EvolveCommandClient } from './evolve-command-client'
import { readEvolveVaultName, StudioTicketKnowledge } from './studio-ticket-knowledge'

const ENABLED_ID = 'ticket-knowledge:enabled'

/**
 * Starts the accepted-ticket hand-off to Evolve. The first start records when it was enabled;
 * only tickets accepted after that go to the knowledge layer, so old ones are not back-filled.
 */
export function startStudioTicketKnowledge(
  store: StudioTicketStore,
  events: StudioRuntimeEventStore,
  userDataPath: string,
  runtimeRoot = join(homedir(), '.local', 'share', 'agent-evolve-runtime')
): StudioTicketKnowledge {
  const enabled =
    events.latest('delivery', ENABLED_ID) ??
    events.append({ kind: 'delivery', level: 'info', objectId: ENABLED_ID, state: 'enabled' })
  const knowledge = new StudioTicketKnowledge({
    store,
    events,
    client: new EvolveCommandClient({ runtimeRoot }),
    receiptsDir: join(userDataPath, 'studio-ticket-receipts'),
    vaultName: () => readEvolveVaultName(runtimeRoot),
    since: enabled?.at ?? new Date().toISOString()
  })
  knowledge.start()
  return knowledge
}
