/** Easel workflow qualification admits new business runs only through n8n. */
export function resolveEaselWorkflowConsumer(override) {
  const consumer = override ?? 'n8n'
  if (consumer === 'native_v2') {
    throw new Error('easel_workflow_native_v2_admission_retired')
  }
  if (consumer !== 'n8n') {
    throw new Error('Unknown Easel Workflow consumer')
  }
  return consumer
}
