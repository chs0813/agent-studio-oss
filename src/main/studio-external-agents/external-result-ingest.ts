import { timingSafeEqual } from 'node:crypto'
import { TextDecoder } from 'node:util'
import {
  ExternalParametersSchema,
  ExternalResultSchema,
  externalCallbackStates,
  type ExternalTask
} from './external-agent-contract'
import type { ExternalTaskStore } from './external-task-store'
import { externalHash } from './external-task-store'

const clean = (value: string): string =>
  value.replace(
    // oxlint-disable-next-line no-control-regex -- Discard control and bidi characters from untrusted text.
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    ''
  )
export function decodeExternalResult(bytes: Buffer): unknown {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8'
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes))
}
export class ExternalResultIngest {
  constructor(
    readonly store: ExternalTaskStore,
    private readonly parameters: () => unknown
  ) {}

  authorize(id: string, bearer: string): { code: number; task?: ExternalTask } {
    const task = this.store.get(id)
    const digest = Buffer.from(externalHash(bearer), 'hex')
    const expected = Buffer.from(task?.tokenHash ?? '', 'hex')
    if (
      !task ||
      !bearer ||
      digest.length !== expected.length ||
      !timingSafeEqual(digest, expected)
    ) {
      return { code: 401 }
    }
    const limits = ExternalParametersSchema.parse(this.parameters())
    if (
      this.store.now() >
      Date.parse(task.deadlineAt) + limits.externalTokenGraceHours * 3_600_000
    ) {
      return { code: 410 }
    }
    if (!externalCallbackStates.includes(task.status) && !task.resultHash) {
      return { code: 409 }
    }
    return { code: 200, task }
  }

  result(id: string, bearer: string, bytes: Buffer): number {
    const auth = this.authorize(id, bearer)
    if (!auth.task) {
      return auth.code
    }
    const limits = ExternalParametersSchema.parse(this.parameters())
    if (bytes.length > limits.externalResultMaxBytes) {
      return 413
    }
    const hash = externalHash(bytes)
    if (auth.task.resultHash) {
      return auth.task.resultHash === hash ? 200 : 409
    }
    try {
      const parsed = ExternalResultSchema.parse(decodeExternalResult(bytes))
      const result = {
        ...parsed,
        summary: clean(parsed.summary),
        content: clean(parsed.content),
        artifacts: parsed.artifacts.flatMap((item) => {
          try {
            const url = new URL(item.url)
            return url.protocol === 'https:' && !url.username && !url.password
              ? [{ name: clean(item.name), url: url.href }]
              : []
          } catch {
            return []
          }
        })
      }
      return this.store.saveResult(id, hash, result) ? 200 : 409
    } catch {
      return 400
    }
  }
}
