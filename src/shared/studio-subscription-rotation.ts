import { z } from 'zod'

export const SubscriptionRotationParametersSchema = z
  .object({
    rotationUsedPercent: z.number().min(1).max(100).default(90),
    quotaSnapshotMaxAgeSeconds: z.number().int().min(1).max(3600).default(300),
    /**
     * automatic: Studio switches the signed-in subscription; manual: it only proposes one;
     * off: Studio leaves every account but the signed-in one alone (no usage reads, no token
     * refresh, no switch), so another tool such as SwiftBar can own their credentials.
     */
    rotationMode: z.enum(['automatic', 'manual', 'off']).default('automatic'),
    /**
     * Switch back to an earlier account once it is below this usage; 0 (default) never switches
     * back. Every switch moves active sessions to an account without their prompt cache.
     */
    returnUsedPercent: z.number().min(0).max(100).default(0)
  })
  .strict()
