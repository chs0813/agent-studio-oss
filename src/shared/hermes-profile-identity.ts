const MAX_HERMES_PROFILE_LENGTH = 128

function hasUnsafeHermesProfileChars(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (character === '/' || character === '\\' || code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

export function normalizeHermesProfileName(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.length > MAX_HERMES_PROFILE_LENGTH ||
    hasUnsafeHermesProfileChars(trimmed)
  ) {
    return null
  }
  return trimmed
}

/** Resolve the owning long-lived Hermes Agent from its authoritative session path. */
export function hermesProfileFromTranscriptPath(
  transcriptPath: string | null | undefined
): string | null {
  const parts = (transcriptPath ?? '').split(/[\\/]/).filter(Boolean)
  for (let index = parts.length - 3; index >= 0; index -= 1) {
    if (
      parts[index] !== 'profiles' ||
      (parts[index + 2] !== 'sessions' && !parts[index + 2]?.startsWith('state.db#'))
    ) {
      continue
    }
    return normalizeHermesProfileName(parts[index + 1])
  }
  return null
}
