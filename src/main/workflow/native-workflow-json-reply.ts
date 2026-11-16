/** Native CLIs may annotate one explicitly labelled JSON result. Reuse the file-pointer
 * wrapper handling; the selected native reply, ambiguity checks and schema stay authoritative. */
export function unwrapNativeWorkflowJsonReply(raw: string): string {
  const wrapped = /^\s*```(?:json)?\r?\n([\s\S]*?)\r?\n```\s*$/.exec(raw)
  if (wrapped) {
    return wrapped[1] ?? raw
  }
  const block = /(?:^|\r?\n)```json\r?\n([\s\S]*?)\r?\n```(?=\r?\n|$)/.exec(raw)
  if (!block) {
    return raw
  }
  const annotations = raw.slice(0, block.index) + raw.slice(block.index + block[0].length)
  // More braces or fences could describe another result. Never choose between candidates.
  return /[{}]|```/.test(annotations) ? raw : (block[1] ?? raw)
}

/** The pointer envelope, bound file bytes and schema are verified by the existing caller. */
export function unwrapNativeWorkflowArtifactJsonReply(raw: string): string {
  return unwrapNativeWorkflowJsonReply(raw)
}
