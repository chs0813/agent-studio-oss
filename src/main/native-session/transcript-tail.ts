import { open } from 'node:fs/promises'

const FIRST_WINDOW = 256 * 1024
/** Long sessions reach hundreds of MB; reading one whole stalls the main process. */
export const TRANSCRIPT_TAIL_LIMIT = 32 * 1024 * 1024

/**
 * The complete lines at the end of a JSONL transcript, newest last, read in growing windows from
 * the end until `enough` accepts them or `limit` bytes were read. A cut first line is dropped.
 */
export async function readTranscriptTail(
  path: string,
  enough: (lines: readonly string[], whole: boolean) => boolean,
  limit = TRANSCRIPT_TAIL_LIMIT
): Promise<{ lines: string[]; whole: boolean }> {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    let window = Math.min(FIRST_WINDOW, size)
    for (;;) {
      const start = size - window
      const buffer = Buffer.alloc(window)
      await handle.read(buffer, 0, window, start)
      const lines = buffer.toString('utf8').split(/\r?\n/u)
      const whole = start === 0
      if (!whole) {
        lines.shift()
      }
      if (whole || window >= limit || enough(lines, whole)) {
        return { lines, whole }
      }
      window = Math.min(window * 4, limit, size)
    }
  } finally {
    await handle.close()
  }
}
