import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { assertClipboardImageByteLengthWithinLimit } from '../../shared/clipboard-image'
import type { NativeSessionAttachment } from '../../shared/native-session-attachments'

export type AcpPromptBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export type ClaudePromptBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image'
      source: { type: 'base64'; media_type: string; data: string }
    }

const IMAGE_MIME_BY_EXTENSION: Readonly<Record<string, NativeSessionAttachmentMime>> = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
}

type NativeSessionAttachmentMime = Extract<NativeSessionAttachment, { kind: 'image' }>['mimeType']

export function assertNativeImageMimeMatchesPath(
  attachment: Extract<NativeSessionAttachment, { kind: 'image' }>
): void {
  const expected = IMAGE_MIME_BY_EXTENSION[extname(attachment.path).toLowerCase()]
  if (!expected || expected !== attachment.mimeType) {
    throw new Error('native_attachment_image_mime_mismatch')
  }
}

export async function readNativeImageBase64(
  attachment: Extract<NativeSessionAttachment, { kind: 'image' }>
): Promise<string> {
  assertNativeImageMimeMatchesPath(attachment)
  let size: number
  try {
    size = (await stat(attachment.path)).size
  } catch {
    throw new Error('native_attachment_image_read_failed')
  }
  assertClipboardImageByteLengthWithinLimit(size)
  let bytes: Buffer
  try {
    bytes = await readFile(attachment.path)
  } catch {
    throw new Error('native_attachment_image_read_failed')
  }
  assertClipboardImageByteLengthWithinLimit(bytes.byteLength)
  return bytes.toString('base64')
}

export function formatNativeAttachmentReferences(
  attachments: readonly NativeSessionAttachment[]
): string {
  return attachments
    .filter((attachment) => attachment.kind !== 'image')
    .map((attachment) => {
      const label = attachment.kind === 'directory' ? 'Local directory' : 'Local file'
      return `[${label}: ${attachment.name || basename(attachment.path)}] ${attachment.path}`
    })
    .join('\n')
}

export async function compileAcpPromptBlocks(
  text: string,
  attachments: readonly NativeSessionAttachment[] = []
): Promise<AcpPromptBlock[]> {
  const references = formatNativeAttachmentReferences(attachments)
  const promptText = [text, references].filter(Boolean).join('\n\n')
  const blocks: AcpPromptBlock[] = promptText ? [{ type: 'text', text: promptText }] : []
  for (const attachment of attachments) {
    if (attachment.kind !== 'image') {
      continue
    }
    blocks.push({
      type: 'image',
      data: await readNativeImageBase64(attachment),
      mimeType: attachment.mimeType
    })
  }
  return blocks
}

export function serializeClaudeStreamJsonInput(content: ClaudePromptBlock[]): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content } })
}

export async function compileClaudeStreamJsonInput(
  text: string,
  attachments: readonly NativeSessionAttachment[]
): Promise<string> {
  const references = formatNativeAttachmentReferences(attachments)
  const promptText = [text, references].filter(Boolean).join('\n\n')
  const content: ClaudePromptBlock[] = promptText ? [{ type: 'text', text: promptText }] : []
  for (const attachment of attachments) {
    if (attachment.kind !== 'image') {
      continue
    }
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: attachment.mimeType,
        data: await readNativeImageBase64(attachment)
      }
    })
  }
  return serializeClaudeStreamJsonInput(content)
}

export function compileCodexInput(
  text: string,
  attachments: readonly NativeSessionAttachment[] = []
): Record<string, unknown>[] {
  const references = formatNativeAttachmentReferences(attachments)
  const promptText = [text, references].filter(Boolean).join('\n\n')
  const input: Record<string, unknown>[] = [{ type: 'text', text: promptText, text_elements: [] }]
  for (const attachment of attachments) {
    if (attachment.kind === 'image') {
      assertNativeImageMimeMatchesPath(attachment)
      input.push({ type: 'localImage', path: attachment.path })
      continue
    }
    input.push({ type: 'mention', name: attachment.name, path: attachment.path })
  }
  return input
}
