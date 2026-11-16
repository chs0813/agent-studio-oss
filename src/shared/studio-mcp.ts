import { z } from 'zod'
import type { NativeSessionBinding } from './native-session-adapter-types'

const name = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((value) => Boolean(value.trim()) && value !== 'studio_room' && !/\p{Cc}/u.test(value))
const text = z
  .string()
  .max(65_536)
  .refine((value) => !value.includes('\0'))
const fields = z
  .record(
    z
      .string()
      .min(1)
      .max(256)
      .refine((value) => !value.includes('=') && !value.includes('\0')),
    text
  )
  .refine((value) => Object.keys(value).length <= 256)
const headers = fields.refine((value) =>
  Object.entries(value).every(
    ([key, value]) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(key) && !/[\r\n]/u.test(value)
  )
)
export const StudioMcpRefSchema = z
  .object({
    sourceId: z.string().regex(/^[a-f0-9]{64}$/),
    name,
    revision: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
export type StudioMcpRef = z.infer<typeof StudioMcpRefSchema>
export const StudioMcpRefsSchema = z
  .array(StudioMcpRefSchema)
  .max(64)
  .refine((refs) => new Set(refs.map((ref) => ref.name)).size === refs.length, {
    message: 'studio_mcp_duplicate_name'
  })
const url = text.refine((value) => {
  try {
    const parsed = new URL(value)
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
  } catch {
    return false
  }
})
export const StudioMcpServerSchema = z.discriminatedUnion('transport', [
  z
    .object({
      transport: z.literal('stdio'),
      command: text.min(1).refine((value) => Boolean(value.trim())),
      args: z.array(text).max(256),
      env: fields.optional()
    })
    .strict(),
  z.object({ transport: z.enum(['http', 'sse']), url, headers: headers.optional() }).strict()
])
export type StudioMcpServer = z.infer<typeof StudioMcpServerSchema>
export type StudioMcpResolvedServer = { name: string; server: StudioMcpServer }
export type StudioMcpResolver = (
  binding: NativeSessionBinding
) => Promise<StudioMcpResolvedServer[]>
export const StudioMcpRegisterSchema = z
  .object({
    sourceId: z.string().regex(/^[a-f0-9]{64}$/),
    expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
    name,
    server: StudioMcpServerSchema
  })
  .strict()
export const StudioMcpDistributionSchema = z
  .object({
    agentId: z.string().min(1).max(160),
    expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    refs: StudioMcpRefsSchema
  })
  .strict()
export type StudioMcpInventory = {
  sources: {
    id: string
    provider: 'claude' | 'codex'
    label: string
    revision: string
    status: 'available' | 'unavailable'
    canRegister: boolean
    issue?: string
  }[]
  servers: {
    ref: StudioMcpRef
    provider: 'claude' | 'codex'
    transport: StudioMcpServer['transport'] | 'unknown'
    available: boolean
    issue?: string
  }[]
  distribution: 'additional-session-tools'
  inherited: 'native-user-and-project'
}
