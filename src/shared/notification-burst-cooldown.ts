const NOTIFICATION_COOLDOWN_MS = 5000
const MAX_RECENT_NOTIFICATION_KEYS = 50

function pruneRecentNotifications(
  recentNotifications: Map<string, number>,
  now: number,
  cooldownMs: number,
  maxKeys: number
): void {
  if (recentNotifications.size <= maxKeys) {
    return
  }

  for (const [key, ts] of recentNotifications) {
    if (now - ts >= cooldownMs) {
      recentNotifications.delete(key)
    }
  }

  while (recentNotifications.size > maxKeys) {
    const oldest = recentNotifications.keys().next()
    if (oldest.done) {
      break
    }
    recentNotifications.delete(oldest.value)
  }
}

export function reserveNotificationCooldown(
  recentNotifications: Map<string, number>,
  dedupeKey: string,
  now: number,
  options: { cooldownMs?: number; maxKeys?: number } = {}
): boolean {
  const cooldownMs = options.cooldownMs ?? NOTIFICATION_COOLDOWN_MS
  const lastSentAt = recentNotifications.get(dedupeKey)
  if (lastSentAt !== undefined && now - lastSentAt < cooldownMs) {
    return false
  }
  recentNotifications.delete(dedupeKey)
  recentNotifications.set(dedupeKey, now)
  pruneRecentNotifications(
    recentNotifications,
    now,
    cooldownMs,
    options.maxKeys ?? MAX_RECENT_NOTIFICATION_KEYS
  )
  return true
}
