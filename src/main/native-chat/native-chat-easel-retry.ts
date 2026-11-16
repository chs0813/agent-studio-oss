import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import {
  NativeChatEaselRetrySchema,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'

export function nativeQueueTextSha256(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`
}

export function isNativeEaselRetry(
  parent: NativeChatQueueItem,
  child: NativeChatQueueItem
): boolean {
  const parsed = NativeChatEaselRetrySchema.safeParse(child.easelRetry)
  if (!parsed.success || parent.status !== 'completed' || !parent.turnId) {
    return false
  }
  const proof = parsed.data
  return (
    proof.parentTurnId === parent.turnId &&
    proof.parentTextSha256 === nativeQueueTextSha256(parent.text) &&
    proof.textSha256 === nativeQueueTextSha256(child.text) &&
    proof.baseReportPath === (parent.easelRetry?.baseReportPath ?? proof.failedReportPath) &&
    proof.failedReportPath === (parent.easelRetry?.attemptReportPath ?? proof.baseReportPath) &&
    proof.attemptReportPath ===
      posix.join(posix.dirname(proof.baseReportPath), 'attempts', child.id, 'stage-report.json')
  )
}
