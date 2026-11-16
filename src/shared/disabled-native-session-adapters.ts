/** Native adapters include desktop systems that are not terminal Agent types. */
export function normalizeDisabledNativeSessionAdapters(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  return [
    ...new Set(
      value.filter(
        (item): item is string =>
          typeof item === 'string' && item.length > 0 && item.trim() === item
      )
    )
  ]
}

export function isNativeSessionAdapterEnabled(system: string, disabled: unknown): boolean {
  return !normalizeDisabledNativeSessionAdapters(disabled).includes(system)
}
