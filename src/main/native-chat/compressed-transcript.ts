import { Transform, type Readable, type TransformCallback } from 'node:stream'
import { createZstdDecompress } from 'node:zlib'

/**
 * Codex compresses a rollout it is no longer writing to `rollout-….jsonl.zst` (and expands it
 * again when the thread resumes). Readers see the decompressed JSONL; byte offsets refer to it.
 */
const COMPRESSED_TRANSCRIPT_SUFFIX = '.zst'
const COMPRESSED_JSONL_SUFFIX = '.jsonl.zst'

export function isCompressedTranscriptPath(path: string): boolean {
  return path.endsWith(COMPRESSED_TRANSCRIPT_SUFFIX)
}

export function isCompressedJsonlPath(path: string): boolean {
  return path.endsWith(COMPRESSED_JSONL_SUFFIX)
}

/** `rollout-<ts>-<id>` for both `rollout-<ts>-<id>.jsonl` and `….jsonl.zst`. */
export function transcriptStem(fileName: string): string {
  if (fileName.endsWith(COMPRESSED_JSONL_SUFFIX)) {
    return fileName.slice(0, -COMPRESSED_JSONL_SUFFIX.length)
  }
  return fileName.endsWith('.jsonl') ? fileName.slice(0, -'.jsonl'.length) : fileName
}

/**
 * While Codex expands a thread both files can exist for a moment; the plain one is the one it
 * writes, so the compressed twin is dropped.
 */
export function withoutCompressedTwins<T>(items: readonly T[], pathOf: (item: T) => string): T[] {
  const plain = new Set(items.map(pathOf).filter((path) => path.endsWith('.jsonl')))
  return items.filter((item) => {
    const path = pathOf(item)
    return (
      !isCompressedJsonlPath(path) ||
      !plain.has(path.slice(0, -COMPRESSED_TRANSCRIPT_SUFFIX.length))
    )
  })
}

/** Skips the first `start` decompressed bytes, mirroring `createReadStream`'s `start`. */
function skipBytes(start: number): Transform {
  let remaining = start
  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      if (remaining >= chunk.length) {
        remaining -= chunk.length
        callback()
        return
      }
      const rest = chunk.subarray(remaining)
      remaining = 0
      callback(null, rest)
    }
  })
}

/**
 * The decompressed content of a compressed transcript. `end` is ignored: callers derive it from
 * the file's size on disk, which counts compressed bytes, and a compressed rollout is complete.
 */
export function decompressedTranscriptStream(
  raw: Readable,
  options: { start?: number; encoding?: BufferEncoding }
): Readable {
  const decompress = createZstdDecompress()
  const out = skipBytes(options.start ?? 0)
  const fail = (error: Error): void => {
    out.destroy(error)
  }
  raw.on('error', fail)
  decompress.on('error', fail)
  out.on('close', () => {
    raw.destroy()
    decompress.destroy()
  })
  raw.pipe(decompress).pipe(out)
  if (options.encoding) {
    out.setEncoding(options.encoding)
  }
  return out
}

/** `length` decompressed bytes from `position`, or fewer at the end of the content. */
export async function readDecompressedSlice(
  decompressed: Readable,
  position: number,
  length: number
): Promise<Buffer> {
  const parts: Buffer[] = []
  let total = 0
  try {
    for await (const chunk of decompressed) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      parts.push(buffer)
      total += buffer.length
      if (total >= position + length) {
        break
      }
    }
  } finally {
    decompressed.destroy()
  }
  return Buffer.concat(parts, total).subarray(position, position + length)
}
