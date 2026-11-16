export const APP_ICON_OPTIONS = [
  { id: 'studio-dark', label: 'Studio Dark' },
  { id: 'studio-light', label: 'Studio Light' }
] as const

export type AppIconId = (typeof APP_ICON_OPTIONS)[number]['id']
export const DEFAULT_APP_ICON_ID = 'studio-dark'

/** Old Orca choices all migrate to the approved Studio dark default. */
export function normalizeAppIconId(value: unknown): AppIconId {
  return APP_ICON_OPTIONS.find((option) => option.id === value)?.id ?? DEFAULT_APP_ICON_ID
}
