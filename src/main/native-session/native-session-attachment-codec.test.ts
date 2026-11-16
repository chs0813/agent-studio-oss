import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compileAcpPromptBlocks,
  compileClaudeStreamJsonInput,
  compileCodexInput,
  readNativeImageBase64
} from './native-session-attachment-codec'

const scratch: string[] = []

async function imageFile(name = 'shot.png'): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'native-attachment-codec-'))
  scratch.push(directory)
  const path = join(directory, name)
  await writeFile(path, Buffer.from([1, 2, 3]))
  return path
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((directory) => rm(directory, { recursive: true })))
})

describe('native session attachment codec', () => {
  it('encodes ACP image bytes and labels local path references explicitly', async () => {
    const path = await imageFile()
    await expect(
      compileAcpPromptBlocks('Inspect these inputs.', [
        { kind: 'image', path, mimeType: 'image/png' },
        { kind: 'file', path: '/tmp/report.txt', name: 'report.txt' },
        { kind: 'directory', path: '/tmp/source', name: 'source' }
      ])
    ).resolves.toEqual([
      {
        type: 'text',
        text: 'Inspect these inputs.\n\n[Local file: report.txt] /tmp/report.txt\n[Local directory: source] /tmp/source'
      },
      { type: 'image', data: 'AQID', mimeType: 'image/png' }
    ])
  })

  it('builds Claude stream-json content without placing base64 in arguments', async () => {
    const path = await imageFile('photo.jpg')
    const payload = await compileClaudeStreamJsonInput('Describe it.', [
      { kind: 'image', path, mimeType: 'image/jpeg' }
    ])
    expect(JSON.parse(payload)).toEqual({
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe it.' },
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/jpeg', data: 'AQID' }
          }
        ]
      }
    })
  })

  it('uses Codex native localImage and mention input blocks', () => {
    expect(
      compileCodexInput('Review.', [
        { kind: 'image', path: '/tmp/shot.webp', mimeType: 'image/webp' },
        { kind: 'file', path: '/tmp/spec.md', name: 'spec.md' }
      ])
    ).toEqual([
      { type: 'text', text: 'Review.\n\n[Local file: spec.md] /tmp/spec.md', text_elements: [] },
      { type: 'localImage', path: '/tmp/shot.webp' },
      { type: 'mention', name: 'spec.md', path: '/tmp/spec.md' }
    ])
  })

  it('rejects a MIME/extension mismatch and exposes no image bytes on read failure', async () => {
    const path = await imageFile()
    await expect(
      readNativeImageBase64({ kind: 'image', path, mimeType: 'image/jpeg' })
    ).rejects.toThrow('native_attachment_image_mime_mismatch')
    await expect(
      readNativeImageBase64({
        kind: 'image',
        path: '/tmp/missing-private-image.png',
        mimeType: 'image/png'
      })
    ).rejects.toThrow('native_attachment_image_read_failed')
  })
})
