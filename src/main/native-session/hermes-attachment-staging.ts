import type { NativeSessionAttachment } from '../../shared/native-session-attachments'
import { assertNativeImageMimeMatchesPath } from './native-session-attachment-codec'

type HermesAttachmentRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function readString(record: Record<string, unknown> | null, key: string): string | null {
  const value = record?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export async function stageHermesAttachments(
  request: HermesAttachmentRequest,
  runtimeSessionId: string,
  text: string,
  attachments: readonly NativeSessionAttachment[] = []
): Promise<string> {
  const references: string[] = []
  for (const attachment of attachments) {
    if (attachment.kind === 'directory') {
      references.push(`[Local directory: ${attachment.name}] ${attachment.path}`)
      continue
    }
    if (attachment.kind === 'image') {
      assertNativeImageMimeMatchesPath(attachment)
      const result = readRecord(
        await request('image.attach', {
          session_id: runtimeSessionId,
          path: attachment.path
        })
      )
      if (result?.attached !== true) {
        throw new Error('hermes_image_attach_failed')
      }
      continue
    }
    const result = readRecord(
      await request('file.attach', {
        session_id: runtimeSessionId,
        path: attachment.path,
        name: attachment.name
      })
    )
    const reference = readString(result, 'ref_text')
    if (result?.attached !== true || !reference) {
      throw new Error('hermes_file_attach_failed')
    }
    references.push(reference)
  }
  const prompt = [references.join('\n'), text].filter(Boolean).join('\n\n')
  return prompt || 'What do you see in this image?'
}
