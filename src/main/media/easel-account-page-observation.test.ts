// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { easelAccountCatalogueSchema } from '../../shared/media/easel-platform-accounts'
import {
  observeEaselAccountPage,
  easelAccountPageExpression
} from './easel-account-page-observation'

const catalogue = easelAccountCatalogueSchema.parse(
  JSON.parse(
    readFileSync(
      resolve('resources/plugins/launch/agent-studio.easel/modules/vendor/account-platforms.json'),
      'utf8'
    )
  )
)
function platform(name: string) {
  const value = catalogue.platforms.find((item) => item.platform === name)
  if (!value) {
    throw new Error('Platform metadata missing')
  }
  return value
}
function page(url: string, html: string) {
  vi.stubGlobal('location', new URL(url))
  document.body.innerHTML = html
  const rectangle = new DOMRect(0, 0, 1, 1)
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
    function (this: Element): DOMRectList {
      return {
        0: rectangle,
        length: getComputedStyle(this).display === 'none' ? 0 : 1,
        item: () => rectangle,
        [Symbol.iterator]: () => [rectangle].values()
      }
    }
  )
}
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('does not treat a hidden creator shell or unrelated page as an authenticated account', async () => {
  page(
    'https://cp.kuaishou.com/article/publish/video',
    '<div class="user-line" style="display:none">Stale user</div>'
  )
  expect(await observeEaselAccountPage(platform('kuaishou'))).toMatchObject({
    status: 'unverifiable'
  })
  vi.stubGlobal('location', new URL('https://cp.kuaishou.com.evil.example/'))
  document.body.innerHTML = '<div class="user-line">Fake account</div>'
  expect(await observeEaselAccountPage(platform('kuaishou'))).toMatchObject({
    status: 'unverifiable'
  })
})
it('prioritizes the original visible logout selector and supports its Playwright text selector', async () => {
  page(
    'https://zhuanlan.zhihu.com/write',
    '<div class="AppHeader-userInfo">Old shell</div><button>登录</button>'
  )
  expect(await observeEaselAccountPage(platform('zhihu'))).toMatchObject({ status: 'logged_out' })
})
it('returns a signed-in MP nickname without leaking the token-bearing page URL as a missing avatar', async () => {
  page(
    'https://mp.weixin.qq.com/cgi-bin/home?token=fixturePrivateToken',
    '<div class="weui-desktop-account__nickname">真实昵称</div>'
  )
  const result = await observeEaselAccountPage(platform('wechat-oa'))
  expect(result).toEqual({ status: 'logged_in', name: '真实昵称', avatar: '' })
  expect(JSON.stringify(result)).not.toContain('fixturePrivateToken')
})
it('uses the original Bilibili nav identity API and leaves network failure unverifiable', async () => {
  page('https://www.bilibili.com/', '')
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      code: 0,
      data: { isLogin: true, uname: '账号', face: 'javascript:bad' }
    })
  })
  vi.stubGlobal('fetch', fetch)
  expect(await observeEaselAccountPage(platform('bilibili'))).toEqual({
    status: 'logged_in',
    name: '账号',
    avatar: ''
  })
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://api.bilibili.com/x/web-interface/nav',
    expect.objectContaining({ credentials: 'include', signal: expect.any(AbortSignal) })
  )
  fetch.mockRejectedValue(new Error('Network unavailable'))
  expect(await observeEaselAccountPage(platform('bilibili'))).toMatchObject({
    status: 'unverifiable'
  })
})
it('serializes a self-contained observer for the existing browser eval API', async () => {
  page(
    'https://channels.weixin.qq.com/platform/post/create',
    '<div class="finder-info"><div class="finder-nickname">视频号</div></div>'
  )
  expect(await window.eval(easelAccountPageExpression(platform('weixin-channels')))).toMatchObject({
    status: 'logged_in',
    name: '视频号'
  })
})
