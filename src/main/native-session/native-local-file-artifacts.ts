import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024

function hashRef(...values: string[]): string {
  return createHash('sha256').update(values.join('\u0000')).digest('hex').slice(0, 24)
}

function mediaType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.svg':
      return 'image/svg+xml'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.webp':
      return 'image/webp'
    case '.gif':
      return 'image/gif'
    case '.json':
      return 'application/json'
    case '.pdf':
      return 'application/pdf'
    case '.md':
    case '.mdx':
      return 'text/markdown'
    case '.txt':
      return 'text/plain'
    case '.wav':
      return 'audio/wav'
    case '.mp3':
      return 'audio/mpeg'
    case '.m4a':
      return 'audio/mp4'
    case '.aac':
      return 'audio/aac'
    case '.flac':
      return 'audio/flac'
    case '.mp4':
      return 'video/mp4'
    case '.mkv':
      return 'video/x-matroska'
    case '.mov':
      return 'video/quicktime'
    case '.csv':
      return 'text/csv'
    case '.srt':
      return 'application/x-subrip'
    case '.ass':
    case '.ssa':
      return 'text/x-ssa'
    case '.vtt':
      return 'text/vtt'
    case '.html':
    case '.htm':
      return 'text/html'
    case '.js':
    case '.cjs':
    case '.mjs':
      return 'text/javascript'
    case '.ts':
    case '.tsx':
      return 'text/typescript'
    case '.yaml':
    case '.yml':
      return 'application/yaml'
    default:
      return 'application/octet-stream'
  }
}

function isWithin(root: string, path: string): boolean {
  const relativePath = relative(root, path)
  return relativePath !== '' && !relativePath.startsWith('..') && !isAbsolute(relativePath)
}

export function nativeLocalFileArtifactSnapshot(input: {
  binding: NativeSessionBinding
  rawPath: string
  sourceId: string
  allowAbsolute?: boolean
}): { reference: ArtifactRef; body: Buffer } | null {
  const { binding, rawPath, sourceId } = input
  if (!binding.cwd || !rawPath.trim() || (!input.allowAbsolute && isAbsolute(rawPath))) {
    return null
  }
  try {
    const root = realpathSync(binding.cwd)
    const requestedPath = resolve(root, rawPath)
    if (!input.allowAbsolute && !isWithin(root, requestedPath)) {
      return null
    }
    const path = realpathSync(requestedPath)
    if (!isWithin(root, path)) {
      return null
    }
    const stat = statSync(path)
    if (!stat.isFile() || stat.size > MAX_ARTIFACT_BYTES) {
      return null
    }
    const body = readFileSync(path)
    if (body.byteLength > MAX_ARTIFACT_BYTES) {
      return null
    }
    const sha256 = `sha256:${createHash('sha256').update(body).digest('hex')}` as const
    const scopeId = `${binding.agent}-session:${binding.sessionId}`
    const reference: ArtifactRef = {
      schemaVersion: 1,
      refId: `${binding.agent}-file:${hashRef(binding.sessionId, sourceId, path, sha256)}`,
      kind: 'studio_file',
      scope: {
        kind: 'system',
        id:
          scopeId.length <= 240 ? scopeId : `${binding.agent}-session:${hashRef(binding.sessionId)}`
      },
      uri: pathToFileURL(path).href,
      mediaType: mediaType(path),
      byteLength: body.byteLength,
      sha256
    }
    return { reference, body }
  } catch {
    return null
  }
}

/** Reference and structured JSON consumers share one bounded, root-checked byte snapshot. */
export function nativeLocalFileArtifactRef(
  input: Parameters<typeof nativeLocalFileArtifactSnapshot>[0]
): ArtifactRef | null {
  return nativeLocalFileArtifactSnapshot(input)?.reference ?? null
}

export function nativeLocalFileArtifactMatches(reference: ArtifactRef): boolean {
  if (reference.kind !== 'studio_file' || !reference.sha256 || reference.byteLength === undefined) {
    return false
  }
  try {
    const path = fileURLToPath(reference.uri)
    if (realpathSync(path) !== path) {
      return false
    }
    const stat = statSync(path)
    if (!stat.isFile() || stat.size !== reference.byteLength || stat.size > MAX_ARTIFACT_BYTES) {
      return false
    }
    const body = readFileSync(path)
    return (
      body.byteLength === reference.byteLength &&
      `sha256:${createHash('sha256').update(body).digest('hex')}` === reference.sha256
    )
  } catch {
    return false
  }
}
