export function resolveFeedbackApiUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.AGENT_STUDIO_FEEDBACK_API_URL?.trim()
  if (!raw) {
    throw new Error('Agent Studio feedback service is not configured.')
  }
  const url = new URL(raw)
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Agent Studio feedback service must use HTTPS or loopback HTTP.')
  }
  if (url.hostname === 'onorca.dev' || url.hostname.endsWith('.onorca.dev')) {
    throw new Error('Agent Studio feedback service cannot use the Orca service.')
  }
  return url.toString()
}
