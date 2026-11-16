import { z } from 'zod'

const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
export const easelScenarioEvidenceSchema = z.object({ generatedSha256: sha256 }).passthrough()
export const easelRecipeScenarioEvidenceSchema = easelScenarioEvidenceSchema.extend({
  metadataPath: z.string().min(1),
  artifacts: z.array(z.object({ sha256 }).passthrough())
})
