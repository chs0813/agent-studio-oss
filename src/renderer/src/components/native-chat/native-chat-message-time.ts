export function formatNativeChatMessageTime(
  timestamp: number | null,
  locale?: string
): string | null {
  if (timestamp === null || !Number.isFinite(timestamp)) {
    return null
  }
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(timestamp))
}
