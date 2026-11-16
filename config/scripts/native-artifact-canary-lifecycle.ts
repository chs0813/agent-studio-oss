export type CanaryScope = {
  signal: AbortSignal
  checkpoint: () => void
  onCleanup: (cleanup: () => Promise<void> | void) => void
}

/** Fence late setup continuations before they can acquire resources or send. */
export async function withCanaryDeadline<T>(
  timeoutMs: number,
  operation: (scope: CanaryScope) => Promise<T>
): Promise<T> {
  const controller = new AbortController()
  const cleanups: (() => Promise<void> | void)[] = []
  const scope: CanaryScope = {
    signal: controller.signal,
    checkpoint: () => controller.signal.throwIfAborted(),
    onCleanup: (cleanup) => {
      controller.signal.throwIfAborted()
      cleanups.push(cleanup)
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('canary_global_timeout')
      controller.abort(error)
      reject(error)
    }, timeoutMs)
  })
  let outcome: { ok: true; value: T } | { ok: false; error: unknown }
  try {
    outcome = {
      ok: true,
      value: await Promise.race([Promise.resolve().then(() => operation(scope)), deadline])
    }
  } catch (error) {
    outcome = { ok: false, error }
  } finally {
    clearTimeout(timer)
    controller.abort(new Error('canary_execution_closed'))
  }
  // Run every disposer even if an earlier resource cannot close cleanly.
  const results = await Promise.allSettled(cleanups.toReversed().map(async (cleanup) => cleanup()))
  if (results.some((result) => result.status === 'rejected')) {
    throw new Error('canary_cleanup_unconfirmed')
  }
  if (!outcome.ok) {
    throw outcome.error
  }
  return outcome.value
}
