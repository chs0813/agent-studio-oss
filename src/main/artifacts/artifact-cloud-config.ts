import { app } from 'electron'

const UPSTREAM_ARTIFACT_HOST = 'onorca.dev'

function isPackaged(): boolean {
  try {
    return app?.isPackaged === true
  } catch {
    return false
  }
}

export function resolveArtifactCloudApiUrl(
  override?: string,
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): string {
  const candidate =
    override?.trim() ||
    env.AGENT_STUDIO_ARTIFACTS_API_URL?.trim() ||
    env.ORCA_ARTIFACTS_API_URL?.trim()
  if (!candidate) {
    throw new Error('Agent Studio artifact API is not configured.')
  }
  const url = new URL(candidate)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  const upstream =
    url.hostname === UPSTREAM_ARTIFACT_HOST || url.hostname.endsWith(`.${UPSTREAM_ARTIFACT_HOST}`)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    throw new Error('Artifact API URLs must use HTTPS; local development may use loopback HTTP.')
  }
  if (upstream) {
    throw new Error('Agent Studio does not use the upstream Orca artifact service.')
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Artifact API URL must be an origin without credentials, paths, or parameters.')
  }
  return url.origin
}

export function allowsArtifactCloudAuthOverride(
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): boolean {
  return env.NODE_ENV !== 'production' && !packaged
}
