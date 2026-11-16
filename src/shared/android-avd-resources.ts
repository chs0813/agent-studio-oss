import { z } from 'zod'

const AvdName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/)
export const AndroidAvdCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('catalog') }).strict(),
  z
    .object({
      action: z.literal('create'),
      name: AvdName,
      systemImage: z
        .string()
        .regex(/^system-images;android-[a-zA-Z0-9_-]+;[a-zA-Z0-9_-]+;[a-zA-Z0-9_-]+$/)
    })
    .strict(),
  z
    .object({ action: z.literal('assign'), name: AvdName, egressId: z.string().min(1).nullable() })
    .strict(),
  z.object({ action: z.literal('retire'), name: AvdName }).strict()
])

export type AndroidAvdCommand = z.infer<typeof AndroidAvdCommandSchema>
export type AndroidAvdCatalog = {
  images: string[]
  instances: {
    name: string
    state: 'running' | 'stopped' | 'missing' | 'unverifiable'
    egressId: string | null
  }[]
  exits: { id: string; name: string; supported: boolean; allowShared: boolean; busy: boolean }[]
}
