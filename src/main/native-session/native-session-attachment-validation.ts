import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import {
  NativeSessionAttachmentsSchema,
  type NativeSessionAttachment
} from '../../shared/native-session-attachments'
import { assertClipboardImageByteLengthWithinLimit } from '../../shared/clipboard-image'

/** Validate on the execution host without reading referenced file or directory bodies. */
export async function validateNativeSessionAttachments(
  input: unknown
): Promise<NativeSessionAttachment[]> {
  const attachments = NativeSessionAttachmentsSchema.parse(input ?? [])
  for (const attachment of attachments) {
    if (!isAbsolute(attachment.path)) {
      throw new Error('native_attachment_absolute_local_path_required')
    }
    const entry = await stat(attachment.path)
    if (attachment.kind === 'directory' ? !entry.isDirectory() : !entry.isFile()) {
      throw new Error('native_attachment_kind_mismatch')
    }
    await access(attachment.path, constants.R_OK)
    if (attachment.kind === 'image') {
      assertClipboardImageByteLengthWithinLimit(entry.size)
    }
  }
  return attachments
}

export async function describeNativeSessionPath(path: string): Promise<NativeSessionAttachment> {
  if (typeof path !== 'string' || !isAbsolute(path)) {
    throw new Error('native_attachment_absolute_local_path_required')
  }
  const entry = await stat(path)
  const kind = entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : null
  if (!kind) {
    throw new Error('native_attachment_kind_mismatch')
  }
  const attachment = NativeSessionAttachmentsSchema.parse([{ kind, path, name: basename(path) }])[0]
  await validateNativeSessionAttachments([attachment])
  return attachment
}
