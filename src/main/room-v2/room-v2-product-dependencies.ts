import type { StudioReportedModel } from '../../shared/studio-usage'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2AttentionItem } from '../../shared/room-v2-types'

export type RoomV2ProductDependencies = Readonly<{
  listAgents: () => readonly ManagedAgentInstance[]
  readReportedModel?: (roomId: string, agentId: string) => StudioReportedModel | null
  /** Hosts without a workflow authority omit this read-through of native human gates. */
  listWorkflowAttention?: (roomId: string) => readonly RoomV2AttentionItem[]
  repairDeliveryAttention?: (roomId: string) => void
  now?: () => Date
  createId?: (prefix: string) => string
}>
