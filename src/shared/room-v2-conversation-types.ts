import { z } from 'zod'
import { RoomV2ConversationBindingSchema } from './room-v2-types'

/** Providers with the Room native identity and exact-turn contracts. */
export const ROOM_NATIVE_PROVIDERS = [
  'claude',
  'codex',
  'grok',
  'hermes',
  'openclaw',
  'workbuddy',
  'antigravity',
  'opencode'
] as const
export type RoomNativeProvider = (typeof ROOM_NATIVE_PROVIDERS)[number]
export function isRoomNativeProvider(value: string): value is RoomNativeProvider {
  return ROOM_NATIVE_PROVIDERS.some((provider) => provider === value)
}

const id = z.string().trim().min(1).max(200)
export const RoomV2ItemIdSchema = id.refine((value) => value !== 'legacy')
const timestamp = z.iso.datetime({ offset: true })

/** Non-secret execution selectors only; never copy a private transcript or credentials. */
export const RoomV2CreationContextSchema = z
  .object({
    provider: RoomV2ConversationBindingSchema.shape.provider,
    // A global floating Agent is a local provider session without a project
    // directory. Its native owner is still verified separately; a null cwd
    // means the provider chooses its own native default for the Room session.
    cwd: z.string().trim().min(1).max(4_096).nullable(),
    agentInstanceId: id.nullable(),
    model: id.nullable(),
    // Native metadata seed for a new Room thread; never the child thread identity.
    sourceSessionId: id.optional(),
    // Absent only on historical claims. A verified resolver always supplies it,
    // so an old unverified claim cannot silently adopt a current native owner.
    ownerRef: z
      .string()
      .regex(/^native-owner:v1:[a-f0-9]{64}$/)
      .optional()
  })
  .strict()

export const RoomV2CreationRequestSchema = z
  .object({
    roomId: id,
    agentId: id,
    claimId: id,
    context: RoomV2CreationContextSchema,
    createdAt: timestamp
  })
  .strict()

export const RoomV2CreationClaimSchema = RoomV2CreationRequestSchema.extend({
  membershipEpoch: z.number().int().nonnegative().optional(),
  interruptedAt: timestamp.optional(),
  state: z.enum(['creating', 'bound', 'needs_attention']),
  updatedAt: timestamp
}).strict()

export type RoomV2CreationContext = z.infer<typeof RoomV2CreationContextSchema>
export type RoomV2CreationClaim = z.infer<typeof RoomV2CreationClaimSchema>
export type RoomV2CreationClaimResult = { claimed: boolean; claim: RoomV2CreationClaim }
