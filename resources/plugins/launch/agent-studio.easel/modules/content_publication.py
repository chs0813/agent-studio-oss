"""Publication drafts and fixed preparation inputs; execution stays in Studio."""
import json
import re
import uuid
from pathlib import Path

from content_paths import atomic_json, digest, inside, publish_text, read_json
from content_skills import execute as skill
from publishing_task import instructions

PLATFORMS = {'xiaohongshu', 'douyin', 'kuaishou', 'weixin-channels', 'zhihu', 'bilibili', 'wechat-oa'}
VIDEO = re.compile(r'\.(mp4|mov|flv|mkv|avi|webm|m4v|wmv|ts|mpe?g)$', re.I)
IMAGE = re.compile(r'\.(png|jpe?g|gif|webp|bmp|svg|avif|heic)$', re.I)
LIMIT = 1024 * 1024


def validate(draft):
    if not isinstance(draft, dict) or set(draft) - {'title', 'body', 'tags', 'platforms', 'overrides', 'media'}:
        raise ValueError('Invalid publication draft')
    if any(not isinstance(draft.get(key), str) for key in ('title', 'body', 'tags')):
        raise ValueError('Draft title, body and tags must be text')
    platforms = draft.get('platforms')
    if (not isinstance(platforms, list) or any(not isinstance(p, str) or p not in PLATFORMS for p in platforms)
            or len(set(platforms)) != len(platforms)):
        raise ValueError('Choose original publication platforms')
    overrides = draft.get('overrides')
    if (not isinstance(overrides, dict) or set(overrides) - PLATFORMS
            or any(not isinstance(text, str) for text in overrides.values())):
        raise ValueError('Invalid platform versions')
    media = draft.get('media', [])
    if not isinstance(media, list) or len(media) > 50 or any(not isinstance(p, str) or not p or len(p) > 4096 for p in media):
        raise ValueError('Invalid media paths')
    value = {**draft, 'media': media}
    if len(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')) > LIMIT:
        raise ValueError('Publish draft exceeds 1 MiB; preserve it as a workspace file')
    return value


def draft_path(paths):
    return inside(paths.workspace, paths.workspace / 'outputs' / '_publish_draft.json')


def load(paths):
    return validate(read_json(draft_path(paths), {'title': '', 'body': '', 'tags': '',
                                               'platforms': ['xiaohongshu', 'douyin'], 'overrides': {}}))


def media_files(paths, draft):
    files = []
    videos = []
    for name in draft['media']:
        path = paths.workspace_file(name)
        if not path.is_file() or not (VIDEO.search(path.name) or IMAGE.search(path.name)):
            raise ValueError('Select existing workspace images or videos')
        videos.append(bool(VIDEO.search(path.name)))
        files.append({'path': path.relative_to(paths.workspace).as_posix(), 'byteLength': path.stat().st_size,
                      'sha256': digest(path)})
    if any(videos) and (len(videos) != 1 or not all(videos)):
        raise ValueError('Images and video cannot be mixed; choose one video or multiple images')
    return files


def prepare(paths, request):
    draft = validate(request['draft'])
    mode = request['mode']
    if (mode not in {'adapt', 'check', 'publish', 'readback'} or not draft['platforms']
            or (mode != 'readback' and not (draft['title'].strip() or draft['body'].strip()))):
        raise ValueError('Enter source content and choose platforms')
    if mode == 'publish':
        from publication_guard import validate_outbound
        validate_outbound(draft)
    files = [] if mode == 'readback' else media_files(paths, draft)
    identifier = uuid.uuid4().hex
    snapshot = inside(paths.workspace, paths.workspace / 'outputs' / 'publication-inputs' / f'{identifier}.json')
    result = f'outputs/publication-results/{identifier}.json'
    value = {'draft': draft, 'mode': mode, 'mediaFiles': files, 'resultPath': result}
    publish_text(snapshot, json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    sha = digest(snapshot)
    requirement = (
        '按原platform-specs改写全部选中平台，输出可复制的纯文本正文，不要Markdown排版；保留各平台原生话题标签。'
        '结果JSON为{"inputSha256":"给定SHA","overrides":{"平台key":"完整正文"}}，必须包含全部选中平台。'
        if mode == 'adapt' else
        '检查母版和各平台实际正文的合规风险，列问题词及替换建议、标题/钩子评分与备选、'
        '已选画像一致性、字数/附件缺项；给出可发或建议修改的审核建议，不能声称账号已经授权。'
        '结果JSON为{"inputSha256":"给定SHA","report":"完整审核报告"}。')
    if mode in {'publish', 'readback'}:
        requirement = ('按当前阶段执行发布/回读，只有人工确认通过后才提交。' if mode == 'publish'
                       else '只读所选平台的当前账号、发布状态和实时统计，不上传或发布。')
    user_input = json.dumps({'snapshotPath': snapshot.relative_to(paths.workspace).as_posix(),
                             'inputSha256': sha, 'resultPath': result, 'mode': mode,
                             'instruction': '先读取固定输入JSON并验证字节SHA256；勿读取后来编辑的草稿。'
                             '媒体使用前核对mediaFiles中的路径、字节数与SHA，不得假称已看过未读取的附件。' + requirement
                             + '输出UTF-8 JSON到resultPath，正文不得截断；不要改输入快照。'}, ensure_ascii=False)
    if mode == 'publish':
        from publication_workflow_task import prepare as publication_workflow
        return publication_workflow(paths, draft, user_input, sha)
    if mode == 'readback':
        from publication_workflow_task import execution_instructions
        read_input = json.loads(user_input)
        read_input['instruction'] = ('只读核实选中平台的当前账号、发布状态与实时统计；未指定发布ID时读取账号近期内容列表，'
                                     '不猜测某篇内容对应当前草稿。输出JSON为'
                                     '{"inputSha256":"固定SHA","report":"含来源与时间的完整回读报告"}，写入resultPath。')
        task = skill(paths, {'operation': 'skills.prepare', 'name': 'skill-cross-platform-publish',
                             'input': json.dumps(read_input, ensure_ascii=False)}, publication_intent='readback')
        task['prompt'] += '\n\n' + execution_instructions(paths, 'readback')
        return task
    task = skill(paths, {'operation': 'skills.prepare', 'name': 'skill-content-repurposing' if mode == 'adapt'
                        else 'skill-cross-platform-publish', 'input': user_input})
    task['prompt'] += '\n\n' + instructions(paths)
    return task


def read_result(paths, request):
    name = request['snapshotPath']
    if not isinstance(name, str) or not re.fullmatch(r'outputs/publication-inputs/[a-f0-9]{32}\.json', name):
        raise ValueError('Use the prepared publication snapshot')
    snapshot = paths.workspace_file(name)
    state = read_json(snapshot, None)
    if not isinstance(state, dict) or state.get('mode') not in {'adapt', 'check', 'publish', 'readback'}:
        raise ValueError('Invalid preparation snapshot')
    draft = validate(state['draft'])
    expected = f'outputs/publication-results/{Path(name).stem}.json'
    if state.get('resultPath') != expected:
        raise ValueError('Preparation result path mismatch')
    path = paths.workspace_file(expected)
    if path.stat().st_size > LIMIT:
        raise ValueError('Publication result exceeds 1 MiB')
    value = read_json(path, None)
    sha = digest(snapshot)
    if not isinstance(value, dict) or value.get('inputSha256') != sha:
        raise ValueError('Result does not belong to this preparation input')
    overrides, report = value.get('overrides', {}), value.get('report', '')
    if state['mode'] == 'adapt':
        if (set(value) != {'inputSha256', 'overrides'} or not isinstance(overrides, dict)
                or set(overrides) != set(draft['platforms'])
                or any(not isinstance(text, str) or not text.strip() for text in overrides.values())):
            raise ValueError('Adaptation must contain complete text for each selected platform')
    elif set(value) != {'inputSha256', 'report'} or not isinstance(report, str) or not report.strip():
        raise ValueError('Precheck must contain the real report')
    return {'kind': 'publication_result', 'mode': state['mode'], 'overrides': overrides, 'report': report,
            'resultPath': expected, 'inputSha256': sha}


def execute(paths, request):
    operation = request['operation']
    if operation == 'publication.reports':
        from publication_reports import list_reports
        return list_reports(paths)
    if operation == 'publication.load':
        return {'kind': 'publication_draft', 'draft': load(paths)}
    if operation == 'publication.save':
        load(paths)  # Preserve unreadable existing data instead of overwriting it.
        draft = validate(request['draft'])
        atomic_json(draft_path(paths), draft)
        return {'kind': 'publication_draft', 'draft': draft}
    if operation == 'publication.prepare':
        return prepare(paths, request)
    if operation == 'publication.result':
        return read_result(paths, request)
    raise ValueError('Unknown publication operation')
