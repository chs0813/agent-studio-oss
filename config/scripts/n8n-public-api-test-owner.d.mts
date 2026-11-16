export function createIsolatedN8nApiKey(
  baseUrl: string,
  options?: {
    nativeBridgeCredentials?: boolean
    workflowPublication?: boolean
  }
): Promise<{
  ownerLogin: { email: string; password: string }
  apiKey: string
  revoke(): Promise<void>
}>
