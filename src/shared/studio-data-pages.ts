export const studioDataPageIds = [
  'studio-knowledge',
  'studio-subscriptions',
  'studio-tools',
  'studio-files'
] as const
export type StudioDataPageId = (typeof studioDataPageIds)[number]
