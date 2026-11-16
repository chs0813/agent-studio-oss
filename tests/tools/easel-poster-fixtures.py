"""Supplied marketing copy, offline Swiss styling and original poster structure."""


def document(sparse=False):
    mark = '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 20h16M6 16l6-12 6 12M8 12h8"/></svg>'
    features = [('专注一页', '把夜晚留给一本喜欢的书。'), ('轻巧陪伴', '书桌、床边与阅读角，随手安放。'), ('细节有序', '简洁的轮廓，让日常空间更从容。'), ('留给自己', '每天二十分钟，重新找回阅读节奏。')]
    body = '<h1>让阅读<br>回到日常。</h1>' if sparse else (
        '<header>' + mark + '<span>溪光 / READ IN LIGHT<br>2026 夏季阅读计划</span></header>'
        '<h1>一盏灯。<br>一本书。<br>一个好夜晚。</h1><aside>溪光阅读灯 · 给日常一个安静的角落</aside>'
        '<main>' + ''.join('<section>' + mark + '<div><b>' + title + '</b><p>' + copy + '</p></div></section>' for title, copy in features) + '</main>'
        '<footer><div>开启你的阅读计划<br><small>溪光 · LIGHT FOR EVERYDAY</small></div>'
        '<svg width="128" height="128" viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="92" height="92"/><path d="M24 50h52M50 24v52"/></svg></footer>')
    css = 'html,body{margin:0;width:1080px}body{background:#fafaf8;color:#0a0a0a;font-family:"Noto Sans CJK SC",Arial,sans-serif}.poster{width:1080px;height:1920px;box-sizing:border-box;padding:72px;border-radius:24px;overflow:hidden}header{display:flex;gap:24px;align-items:center;font-size:28px;line-height:1.4}h1{font-size:124px;font-weight:300;line-height:1.12;margin:36px 0 28px}aside{font-size:32px;color:#737373;margin-bottom:38px}section{height:210px;box-sizing:border-box;display:flex;gap:24px;align-items:center;border-top:1px solid #d8d8d4}b{font-size:42px;font-weight:400}p{font-size:30px;color:#737373;line-height:1.5;margin:14px 0}footer{border-top:1px solid #d8d8d4;margin-top:24px;padding-top:32px;display:flex;justify-content:space-between;align-items:center;font-size:40px;line-height:1.6}small{font-size:26px;color:#737373}'
    return '<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body><article class="poster">' + body + '</article></body></html>'
