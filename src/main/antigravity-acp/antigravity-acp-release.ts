/**
 * The Antigravity ACP server release Studio installs, copied from the ACP registry entry
 * (agentclientprotocol/registry, `antigravity-acp/agent.json`). Pinned with its SHA-256 so an
 * install only ever runs the archive Google published; moving to a new release is a code change.
 */
export const ANTIGRAVITY_ACP_VERSION = '1.5.0'

export type AntigravityAcpArtifact = {
  url: string
  sha256: string
  /** The server executable inside the archive. */
  command: string
  args: string[]
}

const BASE = 'https://dl.google.com/agy-extensions/releases'

const ARTIFACTS: Record<string, AntigravityAcpArtifact> = {
  'darwin-arm64': {
    url: `${BASE}/macos/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-darwin-arm64.zip`,
    sha256: 'c82ecb4ef476bfc35cbe5b2745cdddef873b99c9f5bd7fd11e5ca1fc1667a3fc',
    command: 'agy_acp_server.par',
    args: []
  },
  'darwin-x64': {
    url: `${BASE}/macos/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-darwin-x86_64.zip`,
    sha256: '86a94e33b25d4a38ff30526ad844546860aa9ed98698498d9e87d30eb794426e',
    command: 'agy_acp_server.par',
    args: []
  },
  'linux-x64': {
    url: `${BASE}/linux/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-linux-x86_64.zip`,
    sha256: '36f373e8948edf1727b39c7d62b5722d6a4474bdfd72b04ad3d6def571808c9f',
    command: 'agy_acp_server.par',
    args: ['--uid=']
  },
  'linux-arm64': {
    url: `${BASE}/linux/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-linux-arm64.zip`,
    sha256: '1e184f439477b54138e94440056b26a78c0a8075a8fd2ffda637ec31267c6459',
    command: 'agy_acp_server.par',
    args: ['--uid=']
  },
  'win32-x64': {
    url: `${BASE}/windows/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-windows-x86_64.zip`,
    sha256: '6163f6b59b381bae419652dbae167bc8cda0ef29d665c0ba8af3d8c7fddd8867',
    command: 'agy_acp_server.exe',
    args: []
  },
  'win32-arm64': {
    url: `${BASE}/windows/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-windows-arm64.zip`,
    sha256: '340092b8af6dafc71eb15f4a8ec54b4d1f0bce16d1fa4d163b562c50b905f8f4',
    command: 'agy_acp_server.exe',
    args: []
  }
}

export function antigravityAcpArtifact(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): AntigravityAcpArtifact | null {
  return ARTIFACTS[`${platform}-${arch}`] ?? null
}
