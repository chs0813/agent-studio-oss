import { z } from 'zod'

const responseSchema = z.object({ stopReason: z.literal('refusal'), _meta: z.unknown().optional() })
const metadataSchema = z.object({ 'codebuddy.ai/errorMessage': z.string().trim().min(1) })
const errorSchema = z.object({ message: z.string().trim().min(1) })

export function acpPromptRefusalReason(result: unknown): string | null {
  const response = responseSchema.safeParse(result)
  if (!response.success) {
    return null
  }
  const metadata = metadataSchema.safeParse(response.data._meta)
  if (!metadata.success) {
    return 'native_session_prompt_refused'
  }
  const message = metadata.data['codebuddy.ai/errorMessage']
  try {
    const error = errorSchema.safeParse(JSON.parse(message))
    if (error.success) {
      return error.data.message
    }
  } catch {
    // The original SDK also reports plain human-readable error messages.
  }
  return message
}
