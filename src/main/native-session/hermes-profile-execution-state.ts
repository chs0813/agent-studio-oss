import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'

/**
 * Only a profile backend that already exists holds execution evidence: creating one to ask
 * would prove nothing. An unresolvable profile is unverifiable, never an error.
 */
export async function hermesBackendState(
  backends: ReadonlyMap<string, NativeSessionAdapter>,
  keyOf: (binding: NativeSessionBinding) => string,
  binding: NativeSessionBinding,
  turnId?: string
): Promise<NativeSessionExecutionState> {
  try {
    return (
      (await backends.get(keyOf(binding))?.inspectExecutionState?.(binding, turnId)) ??
      'unverifiable'
    )
  } catch {
    return 'unverifiable'
  }
}
