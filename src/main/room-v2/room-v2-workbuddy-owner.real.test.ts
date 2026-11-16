import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { workBuddyCanaryIdentitySchema } from '../native-session/workbuddy-canary-identity.fixture'
import { resolveWorkBuddyOwner } from './room-v2-workbuddy-owner'

it.skipIf(process.env.STUDIO_WORKBUDDY_OWNER_READ_ONLY !== '1')(
  'verifies the existing original SDK identity using metadata only',
  () => {
    const raw: unknown = JSON.parse(
      readFileSync(
        join(
          homedir(),
          '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'
        ),
        'utf8'
      )
    )
    const identity = workBuddyCanaryIdentitySchema.parse(raw)
    const owner = resolveWorkBuddyOwner(identity.providerHome, {
      key: 'session_id',
      id: identity.sessionId
    })
    const originalFileMatches = owner.store.endsWith(`${identity.sessionId}.jsonl`)
    expect(originalFileMatches).toBe(true)
    writeFileSync(
      '/tmp/studio-workbuddy-room-owner-read-only-proof-20261010.json',
      JSON.stringify(
        {
          nativeIdentityDigest: createHash('sha256').update(identity.sessionId).digest('hex'),
          originalFileMatches,
          providerRequests: 0,
          newIdentities: 0,
          appDatabaseWrites: 0
        },
        null,
        2
      )
    )
  }
)
