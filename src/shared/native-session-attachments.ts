import { z } from 'zod'
import { NATIVE_FILE_DROP_MAX_PATHS, NATIVE_FILE_DROP_MAX_PATH_BYTES } from './native-file-drop'
import { getClipboardTextByteLength } from './clipboard-text'

const attachmentPath = z
  .string()
  .min(1)
  .max(NATIVE_FILE_DROP_MAX_PATH_BYTES)
  .refine((path) => !path.includes('\0'), 'Attachment paths cannot contain NUL')

export const NativeSessionAttachmentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('image'),
    path: attachmentPath,
    mimeType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
  }),
  z.object({ kind: z.literal('file'), path: attachmentPath, name: z.string().min(1).max(1024) }),
  z.object({
    kind: z.literal('directory'),
    path: attachmentPath,
    name: z.string().min(1).max(1024)
  })
])

export const NativeSessionAttachmentsSchema = z
  .array(NativeSessionAttachmentSchema)
  .max(NATIVE_FILE_DROP_MAX_PATHS)
  .refine(
    (items) =>
      items.reduce((bytes, item) => bytes + getClipboardTextByteLength(item.path), 0) <=
      NATIVE_FILE_DROP_MAX_PATH_BYTES,
    'Attachment paths exceed the total byte limit'
  )

export type NativeSessionAttachment = z.infer<typeof NativeSessionAttachmentSchema>

/** A path reference is not an upload or a claim of native multimodal support. */
export type NativeSessionAttachmentInput = {
  image: 'none' | 'provider_content' | 'local_path_reference'
  file: 'none' | 'provider_content' | 'local_path_reference'
  directory: 'none' | 'local_path_reference'
}
