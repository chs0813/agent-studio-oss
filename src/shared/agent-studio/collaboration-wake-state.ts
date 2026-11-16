import { z } from 'zod'

export const WakeStateSchema = z.enum([
  'held',
  'requested',
  'accepted',
  'coalesced',
  'starting',
  'running',
  'completed',
  'failed',
  'rejected',
  'expired',
  'cancelled',
  'unknown'
])
export type WakeState = z.infer<typeof WakeStateSchema>
