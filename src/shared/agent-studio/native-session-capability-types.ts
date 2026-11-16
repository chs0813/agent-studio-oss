import { z } from 'zod'

export const NativeSessionAdapterCapabilitiesSchema = z
  .object({
    resume: z.boolean(),
    createSession: z.boolean(),
    send: z.boolean(),
    abort: z.boolean(),
    history: z.enum(['none', 'snapshot', 'incremental']),
    modelSelection: z.enum(['none', 'launch_only', 'structured']),
    wake: z.enum(['attached_only', 'resumable', 'launchable']),
    deliveryReceipt: z.enum(['accepted_only', 'lifecycle_events', 'terminal_result']),
    concurrency: z.enum(['single_writer', 'multi_writer', 'provider_managed'])
  })
  .strict()
export type NativeSessionAdapterCapabilities = z.infer<
  typeof NativeSessionAdapterCapabilitiesSchema
>

export const NATIVE_SESSION_CAPABILITY_PROFILES = {
  nativeCli: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'none',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'lifecycle_events',
    concurrency: 'single_writer'
  },
  codexAppServer: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'none',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'lifecycle_events',
    concurrency: 'single_writer'
  },
  grokAcp: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'incremental',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'lifecycle_events',
    concurrency: 'single_writer'
  },
  workbuddyAcp: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'snapshot',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'terminal_result',
    concurrency: 'single_writer'
  },
  hermesGateway: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'incremental',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'lifecycle_events',
    concurrency: 'single_writer'
  },
  standardAcp: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'snapshot',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'terminal_result',
    concurrency: 'single_writer'
  },
  openclawAcp: {
    resume: true,
    createSession: true,
    send: true,
    abort: true,
    history: 'incremental',
    modelSelection: 'structured',
    wake: 'resumable',
    deliveryReceipt: 'lifecycle_events',
    concurrency: 'single_writer'
  }
} as const satisfies Record<string, NativeSessionAdapterCapabilities>
