"""Content-bearing HTML fixtures for the original card renderer and density audit."""


def document(variant='quote', count=1, sparse=False):
    width, height = (1600, 900) if variant == 'quote' else (1080, 1440)
    content = []
    for index in range(count):
        if sparse:
            body = '<h1>Only a heading</h1>'
        elif variant == 'quote':
            body = '<header>INSIGHT / 迁移验收</header><h1>让事实走完整条链。<br>让产物保留真实来源。<br>让交付经得起复验。</h1><section>01 / 原脚本　02 / 原技能　03 / 真实成品</section><aside>工程验收：复用现有执行宿主、工作区和产物引用。</aside><footer>Agent Studio · Easel / 2026-10-06</footer>'
        else:
            body = '<header>FIELD NOTES / 迁移工作札记</header><h1>从原能力到<br>真实交付</h1>' + ''.join(f'<section><b>{i:02} / {label}</b><p>{detail}</p></section>' for i, (label, detail) in enumerate([
                ('保留源码', '核对原文件，记录字节与哈希。'),
                ('复用宿主', '通过既有工作区执行和发布。'),
                ('核对成品', '看真实尺寸、像素与引用。'),
                ('审计布局', '检查内容跨度与底部空白。'),
                ('保存证据', '明确实际完成和仍待验证。'),
            ], 1)) + f'<footer>Agent Studio · Easel / 卡片 {index + 1}</footer>'
        content.append(f'<article class="card {variant}">{body}</article>')
    css = f'body{{margin:0;background:#ddd}}.card{{box-sizing:border-box;width:{width}px;height:{height}px;background:#fafaf8;color:#0a0a0a;padding:40px 60px;overflow:hidden;font-family:"Noto Sans CJK SC",Arial,sans-serif}}header,footer{{font-size:32px;font-weight:400}}h1{{font-weight:300;margin:24px 0;line-height:1.25}}.quote h1{{font-size:108px}}.quote section{{font-size:38px;margin:30px 0}}.quote aside{{font-size:36px;margin:34px 0}}.quote footer{{margin-top:80px;border-top:1px solid #d8d8d4;padding-top:18px}}.xiaohongshu h1{{font-size:78px;margin:24px 0 26px}}.xiaohongshu section{{height:174px;border-top:1px solid #d8d8d4;padding-top:12px;box-sizing:border-box}}b{{font-size:40px;font-weight:500}}p{{font-size:34px;line-height:1.5;margin:12px 0;color:#737373}}.xiaohongshu footer{{font-size:30px;border-top:1px solid #d8d8d4;padding-top:16px}}'
    return '<!doctype html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body>' + ''.join(content) + '</body></html>'
