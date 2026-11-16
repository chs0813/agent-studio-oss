import { expect, it } from 'vitest'
import { parseClaudeOAuthCredentialsJson } from './claude-oauth-credentials'

it('reads account identity only from the same credential payload as the access token', () => {
  expect(
    parseClaudeOAuthCredentialsJson(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: 'test-token',
          accountId: ' account-a ',
          organizationId: ' org-a '
        }
      }),
      'credentials-file'
    )
  ).toMatchObject({
    token: 'test-token',
    accountIdentity: { accountUuid: 'account-a', organizationUuid: 'org-a' }
  })
  expect(
    parseClaudeOAuthCredentialsJson('{"claudeAiOauth":{"accountUuid":"a"}}', 'credentials-file')
      .accountIdentity
  ).toBeUndefined()
  expect(
    parseClaudeOAuthCredentialsJson(
      '{"claudeAiOauth":{"accessToken":"test","accountUuid":7}}',
      'credentials-file'
    ).accountIdentity
  ).toBeUndefined()
})
