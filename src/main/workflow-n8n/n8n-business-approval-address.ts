import { createHash } from 'node:crypto'
import { z } from 'zod'

const optionsSchema = z.object({ webhookSuffix: z.string().optional() })
const suffixPattern = /^studio-approval-[a-f0-9]{32}$/

export function n8nBusinessApprovalReference(
  executionId: string,
  name: string,
  occurrence: number,
  link: string
): string {
  return `sha256:${createHash('sha256')
    .update(JSON.stringify([executionId, name, occurrence, link]))
    .digest('hex')}`
}

/** Run index belongs to the executing approval node, never the webhook path resolver. */
export function n8nBusinessApprovalReferenceExpression(name: string): string {
  const literal = JSON.stringify(name).replaceAll('{', '\\u007b').replaceAll('}', '\\u007d')
  const suffix = JSON.stringify(n8nBusinessApprovalSuffix(name))
  return `={{ "sha256:" + JSON.stringify([String($execution.id), ${literal}, $runIndex + 1, (() => {
    const base = $execution.resumeUrl;
    const query = base.indexOf("?");
    return query < 0 ? base + "/" + ${suffix} : base.slice(0, query) + "/" + ${suffix} + base.slice(query);
  })()]).hash("sha256") }}`
}

/** Let the original Wait reject a delayed request for another stage. */
export function n8nBusinessApprovalSuffix(nodeName: string): string {
  return `studio-approval-${createHash('sha256').update(nodeName).digest('hex').slice(0, 32)}`
}

export function n8nBusinessApprovalAddress(link: string, options: unknown): string | null {
  const parsed = optionsSchema.safeParse(options ?? {})
  if (!parsed.success) {
    return null
  }
  const suffix = parsed.data.webhookSuffix
  if (!suffix) {
    return link // Retain the original address of already saved executions.
  }
  if (!suffixPattern.test(suffix)) {
    return null
  }
  try {
    const url = new URL(link)
    url.pathname += `/${suffix}`
    return url.href
  } catch {
    return null
  }
}

export function n8nBusinessApprovalPath(path: string, executionPath: string): boolean {
  return (
    path === executionPath ||
    (path.startsWith(`${executionPath}/`) &&
      suffixPattern.test(path.slice(executionPath.length + 1)))
  )
}
