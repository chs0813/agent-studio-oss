import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  describeNativeSessionPath,
  validateNativeSessionAttachments
} from './native-session-attachment-validation'
import { NativeSessionAttachmentsSchema } from '../../shared/native-session-attachments'
import { NATIVE_FILE_DROP_MAX_PATHS } from '../../shared/native-file-drop'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'studio-attachment-validation-'))
  directories.push(root)
  const file = join(root, 'notes.txt')
  const directory = join(root, 'folder')
  await writeFile(file, 'selected fixture')
  await mkdir(directory)
  return { root, file, directory }
}

describe('native session attachment boundary', () => {
  it('retains selected local file and directory references without reading their bodies', async () => {
    const { file, directory } = await fixture()
    const attachments = [
      { kind: 'file', path: file, name: 'notes.txt' },
      { kind: 'directory', path: directory, name: 'folder' }
    ]
    expect(await validateNativeSessionAttachments(attachments)).toEqual(attachments)
    expect(await validateNativeSessionAttachments(undefined)).toEqual([])
    expect(await describeNativeSessionPath(file)).toEqual(attachments[0])
    expect(await describeNativeSessionPath(directory)).toEqual(attachments[1])
  })

  it('rejects relative paths, missing paths, and mismatched kinds before provider submission', async () => {
    const { file, directory, root } = await fixture()
    await expect(
      validateNativeSessionAttachments([{ kind: 'file', path: 'notes.txt', name: 'notes' }])
    ).rejects.toThrow('native_attachment_absolute_local_path_required')
    await expect(
      validateNativeSessionAttachments([{ kind: 'directory', path: file, name: 'notes' }])
    ).rejects.toThrow('native_attachment_kind_mismatch')
    await expect(
      validateNativeSessionAttachments([{ kind: 'file', path: directory, name: 'folder' }])
    ).rejects.toThrow('native_attachment_kind_mismatch')
    await expect(
      validateNativeSessionAttachments([
        { kind: 'file', path: join(root, 'missing'), name: 'missing' }
      ])
    ).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects malformed input and bounded-path overflows', () => {
    expect(
      NativeSessionAttachmentsSchema.safeParse([{ kind: 'file', path: '/x\0y', name: 'x' }]).success
    ).toBe(false)
    expect(
      NativeSessionAttachmentsSchema.safeParse([
        { kind: 'image', path: '/x.svg', mimeType: 'image/svg+xml' }
      ]).success
    ).toBe(false)
    expect(
      NativeSessionAttachmentsSchema.safeParse(
        Array.from({ length: NATIVE_FILE_DROP_MAX_PATHS + 1 }, () => ({
          kind: 'file',
          path: '/x',
          name: 'x'
        }))
      ).success
    ).toBe(false)
    expect(
      NativeSessionAttachmentsSchema.safeParse([
        { kind: 'file', path: `/${'中'.repeat(100_000)}`, name: 'x' }
      ]).success
    ).toBe(false)
  })
})
