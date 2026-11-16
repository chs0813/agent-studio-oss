import { z } from 'zod'

import type { ArtifactRef } from './collaboration-kernel-types'
import type { TaskBusStatus } from './task-bus-types'
import type { ManagedAgentSystem } from '../managed-agent-types'

const boundedId = z.string().trim().min(1).max(200)

export const SessionArtifactQueryRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    managedAgentId: boundedId,
    tabId: boundedId,
    provider: z.enum(['claude', 'hermes', 'openclaw', 'codex', 'grok']),
    providerSessionId: boundedId
  })
  .strict()

export type SessionArtifactQueryRequest = z.infer<typeof SessionArtifactQueryRequestSchema>

export type SessionArtifactBinding = Readonly<{
  managedAgentId: string
  tabId: string
  provider: ManagedAgentSystem
  providerSessionId: string
}>

export type SessionArtifactTask = Readonly<{
  taskKey: string
  taskId: string
  runId: string
  title: string
  status: TaskBusStatus
  updatedAt: string
  artifactRefs: readonly ArtifactRef[]
  rejectedArtifactCount: number
}>

export type SessionArtifactQueryResult =
  | Readonly<{
      status: 'ready'
      binding: SessionArtifactBinding
      matchedTaskCount: number
      tasks: readonly SessionArtifactTask[]
    }>
  | Readonly<{
      status: 'empty'
      binding: SessionArtifactBinding
      matchedTaskCount: number
      rejectedArtifactCount: number
      tasks: readonly []
    }>
  | Readonly<{
      status: 'unbound'
      reason:
        | 'managed_agent_not_found'
        | 'local_workspace_binding_unavailable'
        | 'tab_mismatch'
        | 'provider_session_missing'
        | 'provider_mismatch'
        | 'session_mismatch'
    }>
  | Readonly<{
      status: 'unsupported'
      reason: 'task_bus_read_model_disabled'
    }>
  | Readonly<{
      status: 'error'
      code: 'invalid_request' | 'read_failed' | 'artifact_scope_mismatch'
      rejectedArtifactCount?: number
    }>
