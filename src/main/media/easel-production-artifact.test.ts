import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { it, expect, vi } from 'vitest'
import { openEaselProductionArtifact } from './easel-production-artifact'

it('opens only the recorded unchanged media inside the captured workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'easel-open-'))
  try {
    await mkdir(join(root, 'outputs'))
    await writeFile(join(root, 'outputs', 'clip.mp4'), 'media')
    const artifact = {
      path: 'outputs/clip.mp4',
      bytes: 5,
      mediaType: 'video/mp4',
      sha256: `sha256:${createHash('sha256').update('media').digest('hex')}`
    }
    const open = vi.fn().mockResolvedValue('')
    expect(await openEaselProductionArtifact(root, artifact, open)).toEqual({ accepted: true })
    expect(open).toHaveBeenCalledWith(await realpath(join(root, 'outputs', 'clip.mp4')))
    await writeFile(join(root, 'outputs', 'clip.mp4'), 'changed')
    await expect(openEaselProductionArtifact(root, artifact, open)).rejects.toThrow('changed')
    await expect(
      openEaselProductionArtifact(root, { ...artifact, path: '../secret.mp4' }, open)
    ).rejects.toThrow()
    await symlink(root, join(root, 'outputs', 'loop'))
    await expect(
      openEaselProductionArtifact(root, { ...artifact, path: 'outputs/loop/secret.mp4' }, open)
    ).rejects.toThrow()
    await writeFile(join(root, 'outputs', 'image.png'), 'jpeg')
    await openEaselProductionArtifact(
      root,
      {
        path: 'outputs/image.png',
        bytes: 4,
        mediaType: 'image/jpeg',
        sha256: `sha256:${createHash('sha256').update('jpeg').digest('hex')}`
      },
      open
    )
    expect(open).toHaveBeenCalledTimes(2)
    await writeFile(join(root, 'outputs', 'normalized.wav'), 'audio')
    await openEaselProductionArtifact(
      root,
      {
        path: 'outputs/normalized.wav',
        bytes: 5,
        mediaType: 'audio/wav',
        sha256: `sha256:${createHash('sha256').update('audio').digest('hex')}`
      },
      open
    )
    expect(open).toHaveBeenCalledTimes(3)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
