"""Original news collection, body enrichment, reports and selected native tasks."""
import hashlib
import json
import tempfile
import time
from pathlib import Path

import content_news_sources as sources
import content_planning
import content_skills
from content_paths import atomic_json, digest, inside, read_json


def file(paths):
    return inside(paths.workspace, paths.root / 'news-latest.json')


def identifier(data):
    return hashlib.sha256(json.dumps({key: value for key, value in data.items() if key != 'content'},
        ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:32]


def snapshot(paths):
    value = read_json(file(paths), None)
    if value is None:
        return {'kind': 'news_digest', 'updated': None, 'mode': 'sources', 'query': {'sources': 'all',
            'keyword': '', 'limit': 10, 'briefingProfile': 'creator', 'deep': False}, 'groups': [], 'sources': []}
    if not isinstance(value, dict) or value.get('kind') != 'news_digest' or value.get('mode') not in {'sources', 'briefing'} or not isinstance(value.get('groups'), list) or not isinstance(value.get('sources'), list):
        raise ValueError('Invalid news research; existing data was preserved')
    for group in value['groups']:
        if not isinstance(group, dict) or not isinstance(group.get('items'), list) or not isinstance(group.get('name'), str) or not isinstance(group.get('enrich'), bool):
            raise ValueError('Invalid news section; existing data was preserved')
        for item in group['items']:
            if not isinstance(item, dict) or not isinstance(item.get('data'), dict) or not isinstance(item['data'].get('title'), str) or item.get('id') != identifier(item['data']):
                raise ValueError('Invalid news item; existing data was preserved')
            sources.http_url(item.get('sourceUrl'))
            if item.get('bodyStatus') not in {'not_requested', 'live', 'stale', 'unavailable'}:
                raise ValueError('Invalid news body status; existing data was preserved')
    return value


def selected(value, identifier):
    item = next((item for group in value['groups'] for item in group['items'] if item['id'] == identifier), None)
    if item is None:
        raise ValueError('News item changed or is unavailable; collect before selecting')
    return item


def export(paths, value):
    if value['updated'] is None:
        raise ValueError('Collect news before exporting a report')
    parent = inside(paths.workspace, paths.workspace / 'outputs/资讯简报')
    parent.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(prefix='news-', dir=parent))
    news, daily, _ = sources.vendors()
    if value['mode'] == 'briefing':
        data = {group['name']: [item['data'] for item in group['items']] for group in value['groups']}
        profile = value['query']['briefingProfile']
        if profile not in daily.PROFILES:
            raise ValueError('Invalid stored briefing profile')
        (output / (profile + '_briefing_unified.json')).write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding='utf-8')
        daily.save_individual_sources(data, str(output))
    else:
        news.save_report([item['data'] for group in value['groups'] for item in group['items']], value['query']['sources'], str(output))
    (output / 'research_provenance.json').write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    return {'kind': 'news_export', 'files': [{'path': str(path.relative_to(paths.workspace)),
            'byteLength': path.stat().st_size, 'sha256': 'sha256:' + digest(path)} for path in sorted(output.glob('*.json'))]}


def execute(paths, request):
    operation = request['operation']
    if operation == 'news.catalog':
        return sources.catalog()
    if operation == 'news.fetch':
        value = sources.collect(request)
        atomic_json(file(paths), value)
        return value
    value = snapshot(paths)
    if operation == 'news.latest':
        return value
    if operation == 'news.export':
        return export(paths, value)
    if operation == 'news.enrich':
        ids = request.get('ids')
        if not isinstance(ids, list) or not 1 <= len(ids) <= 20 or any(not isinstance(item, str) for item in ids):
            raise ValueError('Select 1–20 news items for each body request')
        items = [selected(value, item) for item in dict.fromkeys(ids)]
        # Duplicate preset rows keep the same body evidence; there is one stored digest.
        sources.enrich(items)
        updated = {item['id']: item for item in items}
        for group in value['groups']:
            group['items'] = [updated.get(item['id'], item) for item in group['items']]
        atomic_json(file(paths), value)
        return value
    item = selected(value, request.get('id'))
    if operation == 'news.get':
        return {'kind': 'news_item', 'entry': item}
    if operation == 'news.prepare':
        task = content_planning.prepare_topic(paths, item, 'news-' + item['id'], request.get('profile') or paths.selected())
        instruction = content_skills.execute(paths, {'operation': 'skills.get', 'name': 'skill-news-intelligence'})
        task['prompt'] += '\n\n## 原新闻研究技能\n' + instruction['content']
        task['prompt'] += '\n\n原技能采集步骤已经由车间共享模块完成；本次直接使用已采集的来源、摘要和页面文本，不需执行原仓库脚本路径，按原技能生成中文资讯情报简报及3–5个选题方向。时间缺失标未知；补充抓取注明相关度较低；区分材料、分析和未经独立核实的部分。不得执行技能中需要额外授权的发布或消息动作。保留来源、采集时间和正文过期/不可用状态。原脚本文档的source示例rss与profile示例科技账号不是当前合法key，应使用当前11来源与5个简报组合。'
        return task
    if operation == 'news.saveIdea':
        data = item['data']
        source = data.get('url') or item['sourceUrl']
        existing = next((idea for idea in content_planning.read(paths, 'ideas') if idea['title'] == data['title'] and idea.get('source') == source), None)
        if existing:
            return {'kind': 'planning_item', 'category': 'ideas', 'entry': existing}
        note = json.dumps(item, ensure_ascii=False) + '\n来源摘要／提取正文未作独立事实核验；smart_fill 为未命中关键词的补充内容。'
        return content_planning.execute(paths, {'operation': 'ideas.create', 'title': data['title'], 'note': note, 'source': source, 'status': 'pending'})
    raise ValueError('Unknown news operation')
