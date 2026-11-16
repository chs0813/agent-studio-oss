import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { extname, isAbsolute, join, relative } from 'node:path'

export async function openEaselProductionArtifact(
  workspace: string,
  artifact: { path: string; bytes: number; sha256: string; mediaType: string },
  open: (path: string) => Promise<string>
): Promise<{ accepted: true }> {
  const root = await realpath(workspace)
  const outputs = await realpath(join(root, 'outputs'))
  const file = await realpath(join(root, artifact.path))
  function within(parent: string, child: string): boolean {
    const suffix = relative(parent, child)
    return suffix !== '' && !suffix.startsWith('..') && !isAbsolute(suffix)
  }
  if (!within(root, outputs) || !within(outputs, file)) {
    throw new Error('Production artifact is outside workspace outputs')
  }
  const extensions: Record<string, string[]> = {
    'video/mp4': ['.mp4'],
    'video/quicktime': ['.mov'],
    'video/x-matroska': ['.mkv'],
    'audio/wav': ['.wav'],
    'audio/mpeg': ['.mp3'],
    'audio/mp4': ['.m4a'],
    'audio/aac': ['.aac'],
    'audio/flac': ['.flac'],
    'application/json': ['.json'],
    'text/markdown': ['.md'],
    'text/plain': ['.txt'],
    'image/png': ['.png', '.jpg', '.jpeg', '.webp'],
    'image/jpeg': ['.png', '.jpg', '.jpeg', '.webp'],
    'image/webp': ['.png', '.jpg', '.jpeg', '.webp']
  }
  if (!extensions[artifact.mediaType]?.includes(extname(file).toLowerCase())) {
    throw new Error('Unsupported production artifact type')
  }
  const metadata = await stat(file)
  if (!metadata.isFile() || metadata.size !== artifact.bytes) {
    throw new Error('Production artifact changed since it was recorded')
  }
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file)) {
    digest.update(chunk)
  }
  const sha = `sha256:${digest.digest('hex')}`
  if (sha !== artifact.sha256) {
    throw new Error('Production artifact changed since it was recorded')
  }
  const error = await open(file)
  if (error) {
    throw new Error('The system could not open this production artifact')
  }
  return { accepted: true }
}
