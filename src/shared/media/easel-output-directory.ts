import { z } from 'zod'
import { easelOutputProjectMetadataSchema } from './easel-output-metadata'

export const outputPath = z
  .string()
  .refine(
    (path) =>
      (path === 'outputs' || path.startsWith('outputs/')) &&
      !/[\\\0]/.test(path) &&
      path.split('/').every((part) => part && part !== '.' && part !== '..'),
    'Use a path inside outputs'
  )

export const easelOutputBrowseRequestSchema = z
  .object({ operation: z.literal('outputs.browse'), path: outputPath.default('outputs') })
  .strict()

export const easelOutputProjectReadSchema = z
  .object({ operation: z.literal('outputs.project'), path: outputPath })
  .strict()

export const easelOutputPreviewRequestSchema = z
  .object({ operation: z.literal('outputs.preview'), path: outputPath })
  .strict()

export const easelOutputPreviewResultSchema = z
  .object({
    kind: z.literal('output_preview'),
    path: outputPath,
    content: z.string(),
    isBinary: z.boolean(),
    mimeType: z.string().optional(),
    isImage: z.boolean().optional(),
    imageDimensions: z.object({ width: z.number(), height: z.number() }).strict().optional()
  })
  .strict()

export type EaselOutputDirectoryEntry = {
  name: string
  isDirectory: boolean
  isSymlink: boolean
  path?: string
  type?: 'dir' | 'file'
  kind?: 'image' | 'video' | 'audio' | 'text' | 'binary'
  mtime?: number
  size?: number
  fileCount?: number
  children?: EaselOutputDirectoryEntry[]
}

const outputEntry: z.ZodType<EaselOutputDirectoryEntry> = z.lazy(() =>
  z
    .object({
      name: z.string(),
      isDirectory: z.boolean(),
      isSymlink: z.boolean(),
      path: outputPath.optional(),
      type: z.enum(['dir', 'file']).optional(),
      kind: z.enum(['image', 'video', 'audio', 'text', 'binary']).optional(),
      mtime: z.number().finite().optional(),
      size: z.number().int().nonnegative().optional(),
      fileCount: z.number().int().nonnegative().optional(),
      children: z.array(outputEntry).optional()
    })
    .strict()
)

export const easelOutputDirectoryResultSchema = z
  .object({
    kind: z.literal('output_directory'),
    path: outputPath,
    worktreeId: z.string().min(1).optional(),
    entries: z.array(outputEntry),
    project: easelOutputProjectMetadataSchema.nullable()
  })
  .strict()

export type EaselOutputDirectoryValue = z.infer<typeof easelOutputDirectoryResultSchema>
export type EaselOutputPreviewValue = z.infer<typeof easelOutputPreviewResultSchema>
