import { createHash } from 'node:crypto'
import {
  WorkflowRegressionCaseSchema,
  type WorkflowRegressionCase
} from './workflow-regression-case'
import { z } from 'zod'

const timestamp = z.iso.datetime({ offset: true })
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export const WorkflowRegressionCheckSchema = z
  .object({
    id: z.enum([
      'confirmed_case',
      'metadata_only',
      'provider_text_excluded',
      'stable_identity_present',
      'explicit_reference_shape',
      'output_mode_declared',
      'artifact_metadata_confirmed'
    ]),
    passed: z.boolean()
  })
  .strict()

export type WorkflowRegressionCheck = z.infer<typeof WorkflowRegressionCheckSchema>

export const WorkflowRegressionEvaluationSchema = z
  .object({
    schemaVersion: z.literal(1),
    evaluationId: digest,
    caseId: z.string().trim().min(1).max(300),
    harness: z.literal('metadata_contract_v1'),
    authority: z.literal('contract_only'),
    status: z.enum(['passed', 'failed']),
    checks: z.array(WorkflowRegressionCheckSchema).length(7),
    businessAcceptance: z.literal('unknown'),
    generatedAt: timestamp
  })
  .strict()

export type WorkflowRegressionEvaluation = z.infer<typeof WorkflowRegressionEvaluationSchema>

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

function evaluationId(caseRecord: WorkflowRegressionCase): `sha256:${string}` {
  return `sha256:${createHash('sha256')
    .update(
      canonicalJson({
        caseId: caseRecord.caseId,
        previewId: caseRecord.preview.previewId,
        harness: 'metadata_contract_v1'
      })
    )
    .digest('hex')}`
}

/**
 * Runs only deterministic contract checks. It never calls a provider or
 * interprets business output, so a pass remains separate from quality or
 * business acceptance.
 */
export function evaluateWorkflowRegressionCase(
  input: unknown,
  generatedAt = new Date().toISOString()
): WorkflowRegressionEvaluation {
  const caseRecord = WorkflowRegressionCaseSchema.parse(input)
  const preview = caseRecord.preview
  const checks: WorkflowRegressionCheck[] = [
    { id: 'confirmed_case', passed: caseRecord.status === 'confirmed' },
    { id: 'metadata_only', passed: preview.redaction === 'metadata_only' },
    { id: 'provider_text_excluded', passed: preview.containsProviderText === false },
    { id: 'stable_identity_present', passed: /^sha256:[a-f0-9]{64}$/.test(preview.previewId) },
    {
      id: 'explicit_reference_shape',
      passed: preview.input.references.every(
        (reference) => reference.fromNodeId.length > 0 && reference.bindingPath.length > 0
      )
    },
    {
      id: 'output_mode_declared',
      passed:
        preview.expected.outputMode === 'reply_ref' || preview.expected.outputMode === 'structured'
    },
    {
      id: 'artifact_metadata_confirmed',
      passed:
        preview.input.artifacts.length === 0
          ? caseRecord.artifactConfirmation === 'not_applicable'
          : caseRecord.artifactConfirmation === 'metadata_only_confirmed'
    }
  ]
  return WorkflowRegressionEvaluationSchema.parse({
    schemaVersion: 1,
    evaluationId: evaluationId(caseRecord),
    caseId: caseRecord.caseId,
    harness: 'metadata_contract_v1',
    authority: 'contract_only',
    status: checks.every((check) => check.passed) ? 'passed' : 'failed',
    checks,
    businessAcceptance: 'unknown',
    generatedAt
  })
}
