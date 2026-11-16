/** Native tool results carry failures in the result object, not a separate event flag. */
export function hermesToolFailed(value: unknown): boolean {
  if (typeof value === 'string') {
    try {
      return hermesToolFailed(JSON.parse(value))
    } catch {
      return false
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  return (
    ('error' in value && Boolean(value.error)) ||
    ('exit_code' in value && typeof value.exit_code === 'number' && value.exit_code !== 0)
  )
}
