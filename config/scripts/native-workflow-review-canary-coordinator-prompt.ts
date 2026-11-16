/** Reuse the existing native Room context tool, instead of asking a model to retype a long ID. */
export function reviewCanaryCoordinatorToolPrompt(
  tool: string,
  input: { grantId: string; contractId: string; idempotencyKey: string; round?: number },
  reply: string
) {
  const { grantId: _grant, ...args } = input
  return (
    'First call the provided room_get_context tool to read the current active grant. ' +
    'Use the grantId returned by that tool directly as the grantId argument; do not retype or reconstruct it. ' +
    'If using JavaScript tools, keep that returned ID in a variable and pass the variable unchanged. ' +
    `Call the provided ${tool} tool exactly once with that grantId and these other arguments: ` +
    `${JSON.stringify(args)}. Do not invent other fields or dispatch additional rounds. ` +
    `After the tool returns, reply only ${reply}.`
  )
}
