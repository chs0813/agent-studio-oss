"""Author controlled supplied data into the original comparison template for acceptance."""
from pathlib import Path
import re

TEMPLATE = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/comparison-card/references/comparison-template.html'
ROWS = [('售价', '299 元', '399 元'), ('重量', '180 克', '240 克'), ('续航', '12 小时', '18 小时'), ('接口', 'USB-C', 'USB-C'), ('容量', '32 GB', '64 GB'), ('颜色', '暖白', '墨黑'), ('保修', '1 年', '2 年')]


def document(size='xiaohongshu', layout='table', winner=False, sparse=False, template=None):
    height = {'xiaohongshu': 1440, 'weibo': 1080, 'wechat': 1920, 'auto': 2160}[size]
    source = (template or TEMPLATE).read_text()
    matrix = ''.join('<tr><td>' + label + '</td><td>' + a + '</td><td' + (' class="winner"' if winner and label == '容量' else '') + '>' + b + '</td></tr>' for label, a, b in ROWS)
    source = re.sub(r'<tbody>.*?</tbody>', '<tbody>' + matrix + '</tbody>', source, flags=re.S)
    source = source.replace('产品 A', '轻行 A').replace('产品 B', '远行 B').replace('数据来源：官方参数 | 2026-07', '来源：用户提供的虚构示例参数 · 2026-10-06')
    source = source.replace('<span class="watermark">Easel</span>', '<span class="watermark">轻行选物</span>')
    if layout == 'versus':
        body = '<div class="versus-layout">' + ''.join('<div class="side side-' + side + '"><h2>' + title + '</h2><ul class="spec-list">' + ''.join('<li><span class="label">' + row[0] + '</span><span>' + row[index] + '</span></li>' for row in ROWS) + '</ul></div>' for side, title, index in [('a', '轻行 A', 1), ('b', '远行 B', 2)]) + '</div>'
        source = re.sub(r'<table class="comparison-table">.*?</table>', body, source, flags=re.S)
    elif layout == 'pros_cons':
        body = '<div class="pros-cons-layout">' + ''.join('<div class="column ' + name + '"><h3>' + title + '</h3><ul>' + ''.join('<li>' + text + '</li>' for text in values) + '</ul></div>' for name, title, values in [('pros', '轻行 A · 优势', ['价格更低', '重量更轻', '统一接口', '基础容量', '暖白外观', '一年保修']), ('cons', '轻行 A · 取舍', ['续航较短', '容量较小', '单一颜色', '无第二接口', '保修较短', '需自行充电'])]) + '</div>'
        source = re.sub(r'<table class="comparison-table">.*?</table>', body, source, flags=re.S)
    if sparse:
        source = re.sub(r'<body>.*?</body>', '<body><div class="card-container"><h1>只有标题</h1></div></body>', source, flags=re.S)
    css = f'.card-container{{height:{height}px;background:#fafaf8;color:#0a0a0a;border-radius:0;font-family:"Noto Sans CJK SC",Arial,sans-serif}}'
    css += '.card-header{margin-bottom:32px}.card-header .badge{background:#0a0a0a;font-size:24px}.card-header h1{font-size:64px;font-weight:300;color:#0a0a0a}.card-header h1 .vs{color:#737373}.card-header .subtitle{font-size:28px;color:#737373}.comparison-table{background:transparent;border-radius:0;box-shadow:none}.comparison-table thead th{font-size:32px;font-weight:400}.comparison-table thead th.item-a,.comparison-table thead th.item-b{background:transparent;color:#0a0a0a}.comparison-table tbody td{font-size:30px;color:#0a0a0a}.comparison-table tbody td.winner{background:#eaeae6;color:#0a0a0a}.comparison-table tbody td.winner::after{content:" +"}.card-footer{margin-top:32px;font-size:22px;color:#737373}.card-footer .source{font-size:22px}.versus-layout .side,.pros-cons-layout .column{background:transparent;box-shadow:none;border-radius:0;border:1px solid #d8d8d4;display:flex;flex-direction:column}.versus-layout .side h2,.pros-cons-layout .column h3{color:#0a0a0a;font-weight:400}.spec-list,.pros-cons-layout ul{display:flex;flex-direction:column;justify-content:space-around;flex:1}.versus-layout .spec-list li,.pros-cons-layout ul li{font-size:30px;line-height:1.5}.pros-cons-layout li::before{content:"—"!important}'
    return source.replace('</style>', css + '</style>')
