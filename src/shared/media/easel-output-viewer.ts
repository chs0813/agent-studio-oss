import { z } from 'zod'
import { outputPath } from './easel-output-directory'

export const easelOutputViewerRequestSchema = z
  .object({ operation: z.literal('outputs.viewer'), path: outputPath })
  .strict()
export const easelOutputViewerResultSchema = z
  .object({
    kind: z.literal('output_viewer'),
    path: outputPath,
    format: z.enum(['html', 'pdf', 'audio', 'video', 'text']),
    worktreeId: z.string().min(1),
    workspacePath: z.string().min(1),
    filePath: z.string().min(1)
  })
  .strict()
export type EaselOutputViewerRequest = z.infer<typeof easelOutputViewerRequestSchema>
export type EaselOutputViewerValue = z.infer<typeof easelOutputViewerResultSchema>

export function getEaselOutputViewerFormat(
  path: string
): EaselOutputViewerValue['format'] | undefined {
  if (/\.html?$/i.test(path)) {
    return 'html'
  }
  if (/\.pdf$/i.test(path)) {
    return 'pdf'
  }
  if (/\.(mp4|webm|mov|m4v)$/i.test(path)) {
    return 'video'
  }
  if (/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(path)) {
    return 'audio'
  }
  if (/\.json$/i.test(path)) {
    return 'text'
  }
  return undefined
}
