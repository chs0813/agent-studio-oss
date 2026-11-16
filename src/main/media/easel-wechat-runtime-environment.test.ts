import { expect, it } from 'vitest'
import { createEaselWechatRuntimeEnvironment } from './easel-wechat-runtime-environment'

it('projects encrypted-owner credentials only to the explicit WeChat connection operation', async () => {
  const resolve = createEaselWechatRuntimeEnvironment({
    readSetting: (name) => (name === 'WECHAT_APP_ID' ? 'wxFixtureAccount' : ''),
    readSecret: (name) => (name === 'WECHAT_APP_SECRET' ? 'fixtureSecret' : ''),
    environment: {},
    placeholder: /placeholder/i
  })
  expect(await resolve({ operation: 'accounts.wechat.check' })).toEqual({
    WECHAT_APP_ID: 'wxFixtureAccount',
    WECHAT_APP_SECRET: 'fixtureSecret'
  })
  expect(await resolve({ operation: 'publication.prepare' })).toEqual({})
  expect(await resolve({ operation: 'image.generate' })).toEqual({})
  expect(await resolve(null)).toEqual({})
})
it('preserves existing inherited-environment fallback but filters placeholder values', async () => {
  const resolve = createEaselWechatRuntimeEnvironment({
    readSetting: () => '',
    readSecret: () => 'placeholder',
    environment: { WECHAT_APP_ID: 'wxInherited', WECHAT_APP_SECRET: 'fixtureInherited' },
    placeholder: /placeholder/i
  })
  expect(await resolve({ operation: 'accounts.wechat.check' })).toEqual({
    WECHAT_APP_ID: 'wxInherited',
    WECHAT_APP_SECRET: 'fixtureInherited'
  })
})
it('overrides inherited placeholders and propagates encrypted-store failures', async () => {
  const resolve = createEaselWechatRuntimeEnvironment({
    readSetting: () => 'placeholder',
    readSecret: () => '',
    environment: { WECHAT_APP_ID: 'placeholder', WECHAT_APP_SECRET: 'placeholder' },
    placeholder: /placeholder/i
  })
  expect(await resolve({ operation: 'accounts.wechat.check' })).toEqual({
    WECHAT_APP_ID: '',
    WECHAT_APP_SECRET: ''
  })
  const unavailable = createEaselWechatRuntimeEnvironment({
    readSetting: () => '',
    readSecret: () => {
      throw new Error('Encryption unavailable')
    }
  })
  await expect(unavailable({ operation: 'accounts.wechat.check' })).rejects.toThrow(
    'Encryption unavailable'
  )
})
