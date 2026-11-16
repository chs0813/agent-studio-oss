import { z } from 'zod'
import { outputPath } from './easel-output-directory'

export function isProtectedEaselOutputPath(path: string): boolean {
  const first = path.split('/')[1]
  return (
    !first ||
    first.startsWith('_') ||
    first.startsWith('.') ||
    ['analytics', 'wechat'].includes(first.toLowerCase())
  )
}

export const easelOutputDeleteRequestSchema = z
  .object({
    operation: z.literal('outputs.delete'),
    expectedWorktreeId: z.string().min(1),
    path: outputPath.refine(
      (path) => !isProtectedEaselOutputPath(path),
      'System output data is protected'
    )
  })
  .strict()

export const easelOutputDeleteResultSchema = z
  .object({
    kind: z.literal('output_deleted'),
    ok: z.literal(true),
    deleted: outputPath,
    type: z.enum(['dir', 'file'])
  })
  .strict()

export type EaselOutputDeleteRequest = z.infer<typeof easelOutputDeleteRequestSchema>
export type EaselOutputDeleteValue = z.infer<typeof easelOutputDeleteResultSchema>
