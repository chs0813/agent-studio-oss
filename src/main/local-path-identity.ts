import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { normalizeRuntimePathForComparison } from '../shared/cross-platform-path'

/** Execution-host local paths only; remote paths must be resolved by their owner. */
export function localPathsEqual(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  if (left === right) {
    return true
  }
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false
  }
  if (normalizeRuntimePathForComparison(left) === normalizeRuntimePathForComparison(right)) {
    return true
  }
  if (!isAbsolute(left) || !isAbsolute(right)) {
    return false
  }
  try {
    return (
      normalizeRuntimePathForComparison(realpathSync(left)) ===
      normalizeRuntimePathForComparison(realpathSync(right))
    )
  } catch {
    // Unavailable directories cannot prove that different spellings share an owner.
    return false
  }
}
