/**
 * The Antigravity ACP server release Studio installs, copied from the ACP registry entry
 * (agentclientprotocol/registry, `antigravity-acp/agent.json`). Pinned with its SHA-256 so an
 * install only ever runs the archive Google published; moving to a new release is a code change.
 */
export const ANTIGRAVITY_ACP_VERSION = '1.4.4'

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
    sha256: 'a3cf324046396380fcd8c055a4a4c83ac4ea74a38ea883ccbfce5ca1e9927ae9',
    command: 'agy_acp_server.par',
    args: []
  },
  'darwin-x64': {
    url: `${BASE}/macos/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-darwin-x86_64.zip`,
    sha256: '019e6ce30cf906ba94b761d752c7ccd01a324f4701efca31542de04b60be8fd7',
    command: 'agy_acp_server.par',
    args: []
  },
  'linux-x64': {
    url: `${BASE}/linux/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-linux-x86_64.zip`,
    sha256: 'baf31b7a97602dee359cf2a43f72b6e11c6bf354be874987d80660cd3526bb6a',
    command: 'agy_acp_server.par',
    args: ['--uid=']
  },
  'linux-arm64': {
    url: `${BASE}/linux/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-linux-arm64.zip`,
    sha256: 'b0273227c07cfa1ea5c1d9ff869b64c5b2b39b98862081fcd4c597ec316e0c57',
    command: 'agy_acp_server.par',
    args: ['--uid=']
  },
  'win32-x64': {
    url: `${BASE}/windows/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-windows-x86_64.zip`,
    sha256: '4b68e5936a3d7a60b520aa1ee9479c8be58c43e015f026dc41e7ad17ec54d427',
    command: 'agy_acp_server.exe',
    args: []
  },
  'win32-arm64': {
    url: `${BASE}/windows/agy-acp-server-${ANTIGRAVITY_ACP_VERSION}-windows-arm64.zip`,
    sha256: '655835b095e160d726ee894a10e56960a9a81b03503edbd348079336163b28de',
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
