"""Video-script production interface and script-result validation.

The original `video-script` skill is an Agent instruction: it declares its own inputs, output format
and quality self-check, and it names the original `wordcount.py` as the *judge* for the duration
rule ("用脚本判定，不靠估算"). This module fills the two gaps that skill has in the workshop:

- `prepare` assembles the original task (skill document + selected profile + the shared wordcount
  wiring) for the existing Studio Agent session owner. It never calls a model and never becomes a
  second Agent orchestrator.
- `validate` judges the script the Agent produced: the duration rule through the original
  `wordcount.py`, plus the structural rules the skill states in prose.

The skill document is read through the existing read-only catalogue owner, so its hash stays the
authority. A reference the skill cites but the vendored copy does not contain is reported instead of
being silently ignored.
"""
import re
from pathlib import Path

from content_paths import component, digest, inside
import content_profiles
import content_skills
from vendor import wordcount
import factory_cli

SKILL = 'video-script'
OPERATION = 'script.run'
MODES = ('prepare', 'validate')
AUTHORITY = 'skills/openclaw/video-script/SKILL.md'
SPEED = 250
TOLERANCE = 0.1
TIMECODE_TOLERANCE_SECONDS = 1
SHORT_MAX_SECONDS = 60
MIN_SECONDS = 7
MAX_SECONDS = 1800
MAX_KEY_POINTS = 2000
MAX_CONTENT_TYPE = 40
MAX_SCRIPT_BYTES = 2 * 1024 * 1024
PLATFORMS = ('抖音', '视频号', '小红书', 'B站', 'YouTube')
TONES = ('专业', '轻松', '犀利', '对话感')
REQUEST_FIELDS = {'operation', 'mode', 'topic', 'targetSeconds', 'platform', 'contentType',
                  'keyPoints', 'tone', 'profile', 'scriptPath', 'narrationPath'}
PREPARE_FIELDS = {'operation', 'mode', 'topic', 'targetSeconds', 'platform', 'contentType',
                  'keyPoints', 'tone', 'profile'}
VALIDATE_FIELDS = {'operation', 'mode', 'scriptPath', 'narrationPath', 'targetSeconds'}
REFERENCE = re.compile(r'`(references/[^`\s]+\.md)`')
NARRATION = re.compile(r'^\s*(?:口播|旁白|narration)\s*[:：]\s*(.+?)\s*$', re.MULTILINE)
SHORT_TIME = re.compile(r'\[\s*(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)\s*s\s*\]')
LONG_TIME = re.compile(r'\[\s*(\d{1,2}):(\d{2})\s*[-–~]\s*(\d{1,2}):(\d{2})\s*\]')
SHORT_HOOKS = ('好奇缺口', '模式打断', '身份触发', '痛点共鸣', '权威背书')
LONG_HOOKS = ('抓眼', '承诺', '悬念')
RHYTHM_BREAK = re.compile(r'【[^】\n]{1,20}】')
CALL_TO_ACTION = re.compile(r'CTA|行动号召|号召')
FORBIDDEN_ENDINGS = ('感谢观看', '感谢收看')


def _topic(request):
    return component(request.get('topic', 'video-script'))


def _seconds(request):
    value = request.get('targetSeconds')
    if isinstance(value, bool) or not isinstance(value, int) or not MIN_SECONDS <= value <= MAX_SECONDS:
        raise ValueError('Video script targetSeconds must be an integer from %d to %d'
                         % (MIN_SECONDS, MAX_SECONDS))
    return value


def _mode(seconds):
    return 'short' if seconds <= SHORT_MAX_SECONDS else 'long'


def _skill(paths):
    document = content_skills.execute(paths, {'operation': 'skills.get', 'name': SKILL})
    return document


def _missing_references(markdown):
    """Report references the skill cites that the vendored copy does not carry."""
    root = Path(content_skills.ROOT) / SKILL
    return sorted({name for name in REFERENCE.findall(markdown) if not (root / name).is_file()})


def _fields(request, allowed, mode):
    if set(request) - REQUEST_FIELDS:
        raise ValueError('Unknown video script field')
    if set(request) - allowed:
        raise ValueError('Video script ' + mode + ' does not accept the extra fields: '
                         + ', '.join(sorted(set(request) - allowed)))


def prepare(paths, request):
    _fields(request, PREPARE_FIELDS, 'prepare')
    seconds = _seconds(request)
    topic = _topic(request)
    platform = request.get('platform')
    if platform is not None and platform not in PLATFORMS:
        raise ValueError('Video script platform must be one of ' + ', '.join(PLATFORMS))
    tone = request.get('tone')
    if tone is not None and tone not in TONES:
        raise ValueError('Video script tone must be one of ' + ', '.join(TONES))
    content_type = request.get('contentType')
    if content_type is not None and (not isinstance(content_type, str)
                                     or not content_type.strip()
                                     or len(content_type) > MAX_CONTENT_TYPE):
        raise ValueError('Video script contentType must be short text')
    key_points = request.get('keyPoints')
    if not isinstance(key_points, str) or not key_points.strip() or len(key_points) > MAX_KEY_POINTS:
        raise ValueError('Video script keyPoints must be text up to %d characters' % MAX_KEY_POINTS)

    document = _skill(paths)
    mode = _mode(seconds)
    target = round(seconds / 60 * SPEED)
    narration = 'outputs/%s/narration.txt' % topic
    script = 'outputs/%s/script.md' % topic
    inputs = {'topic': topic, 'targetSeconds': seconds, 'mode': mode, 'platform': platform,
              'contentType': content_type, 'tone': tone, 'keyPoints': key_points}
    sections = ['请执行 /%s。以下是原 Easel 技能说明及其参考资料。' % SKILL,
                '遵循原技能的输入、输出格式和质量自检，不编造数字或事实。',
                '## SKILL.md\n' + document['markdown']]
    references = []
    root = Path(content_skills.ROOT) / SKILL
    for name in sorted(set(REFERENCE.findall(document['markdown']))):
        path = inside(root, root / name)
        if path.is_file():
            expected = next((resource['sha256'] for resource in content_skills.task_resources().get(SKILL, []) if resource['filename'] == name), None)
            if expected is None or digest(path) != expected:
                raise ValueError('Original video-script reference hash mismatch')
            references.append({'path': name, 'sha256': 'sha256:' + expected})
            sections.append('## 参考资料：' + name + '\n' + path.read_text(encoding='utf-8'))
    profile = request.get('profile') or paths.selected()
    if profile:
        context = content_profiles.execute(paths, {'operation': 'profiles.context', 'name': profile})
        sections.append('## 创作者画像：%s\n' % profile + context['content'])
    sections.append(
        '## 本次输入\n'
        + '\n'.join('- %s：%s' % (name, inputs[name]) for name in
                    ('topic', 'targetSeconds', 'platform', 'contentType', 'tone', 'keyPoints'))
        + '\n\n模式判定：目标时长 %d 秒 → %s。' % (seconds, '短视频' if mode == 'short' else '中长视频'))
    sections.append(
        '## 字数脚本接线\n原 wordcount.py 已完整复用到同一共享模块。把**全部口播文案**（去掉时间码、'
        '画面提示等非口播行）单独写入 `' + narration + '`，再校验；不要靠估算。'
        + factory_cli.FILE_CALL + '。\n'
        '计数输入 {"operation":"text.count","path":"' + narration + '"}；'
        '校验输入 {"operation":"text.check","path":"' + narration + '","target":' + str(target)
        + ',"tolerance":' + repr(TOLERANCE) + ',"metric":"social_count"}。\n'
        '返回 value.check.pass、status、range、actual、adjust、advice、stats；value.exitCode 为原脚本判定的 0 或 1。'
        'CLI 自身成功只代表操作完成，必须检查 value.exitCode/pass，未达标继续修改口播后重跑，直到通过。')
    sections.append(
        '## 交付要求\n'
        '完整脚本写入 `' + script + '`，口播文案同时写入 `' + narration + '`。'
        '脚本必须包含：时间码分段、口播、字幕/画面提示、'
        + ('3 个 Hook 变体及其评分、质量评分' if mode == 'short' else '三段式 Hook、节奏中断、留存风险标注')
        + '。时间码按文稿顺序递增，从0秒开始，镜头时长必须为正，'
        '相邻段空档或重叠不能超过1秒。不要在结尾写"感谢观看"。')
    return {'kind': 'script_task', 'skill': SKILL, 'mode': mode, 'input': inputs,
            'profile': profile, 'prompt': '\n\n'.join(sections),
            'skillSha256': document['entry']['sha256'], 'references': references,
            'missingReferences': _missing_references(document['markdown']),
            'targetSeconds': seconds, 'targetCount': target, 'speed': SPEED, 'tolerance': TOLERANCE,
            'expectedOutputs': {'script': script, 'narration': narration},
            'sourceAuthority': AUTHORITY}


def _spans(text):
    # Sorting timestamps would silently repair a script whose shots are out of order.
    spans = [(match.start(), float(match[1]), float(match[2]))
             for match in SHORT_TIME.finditer(text)]
    spans += [(match.start(), int(match[1]) * 60 + int(match[2]),
               int(match[3]) * 60 + int(match[4]))
              for match in LONG_TIME.finditer(text)]
    return [(start, end) for _, start, end in sorted(spans)]


def _narration(paths, request, text):
    value = request.get('narrationPath')
    if value is None:
        lines = NARRATION.findall(text)
        if not lines:
            raise ValueError('Video script has no lines marked 口播:; write the documented format '
                             'or pass narrationPath')
        return '\n'.join(lines), 'script-markers'
    if not isinstance(value, str) or not value:
        raise ValueError('Video script narrationPath must be a workspace path')
    try:
        path = paths.workspace_file(value)
    except FileNotFoundError as error:
        raise ValueError('Video script narrationPath must be an existing workspace file') from error
    if not path.is_file() or path.suffix.lower() not in {'.txt', '.md'}:
        raise ValueError('Video script narrationPath must be a text file')
    if path.stat().st_size > MAX_SCRIPT_BYTES:
        raise ValueError('Video script narrationPath exceeds 2 MiB')
    return path.read_text(encoding='utf-8'), 'narration-file'


def validate(paths, request):
    _fields(request, VALIDATE_FIELDS, 'validate')
    value = request.get('scriptPath')
    if not isinstance(value, str) or not value:
        raise ValueError('Video script validate requires scriptPath')
    try:
        script = paths.workspace_file(value)
    except FileNotFoundError as error:
        raise ValueError('Video script validate requires an existing script file') from error
    if not script.is_file() or script.suffix.lower() not in {'.md', '.txt'}:
        raise ValueError('Video script must be a Markdown or text file')
    if script.stat().st_size > MAX_SCRIPT_BYTES:
        raise ValueError('Video script exceeds 2 MiB')
    text = script.read_text(encoding='utf-8')
    seconds = _seconds(request)
    mode = _mode(seconds)
    target = round(seconds / 60 * SPEED)
    narration, origin = _narration(paths, request, text)
    narration_source = {}
    if origin == 'narration-file':
        source = paths.workspace_file(request['narrationPath'])
        narration_source = {'path': source.relative_to(paths.workspace).as_posix(),
                            'sha256': 'sha256:' + digest(source)}
    counted = wordcount.check(narration, target, TOLERANCE, 'social_count')
    spans = _spans(text)
    monotonic = all(start < end for start, end in spans) and all(
        spans[index][0] <= spans[index + 1][0]
        and spans[index][1] <= spans[index + 1][0] + TIMECODE_TOLERANCE_SECONDS
        for index in range(len(spans) - 1))
    coverage = bool(spans) and monotonic and spans[0][0] == 0 and all(
        abs(spans[index + 1][0] - spans[index][1]) <= TIMECODE_TOLERANCE_SECONDS
        for index in range(len(spans) - 1)) and abs(spans[-1][1] - seconds) <= seconds * TOLERANCE
    if mode == 'short':
        hook = {'variants': sorted(name for name in SHORT_HOOKS if name in text)}
        hook_pass = len(hook['variants']) >= 3
    else:
        hook = {'stages': [name for name in LONG_HOOKS if name in text]}
        hook_pass = len(hook['stages']) == len(LONG_HOOKS)
    cadence = 30 if mode == 'short' else 90
    breaks = len(RHYTHM_BREAK.findall(text))
    required_breaks = max(1, int(seconds // cadence))
    call_to_action = bool(CALL_TO_ACTION.search(text))
    forbidden = [ending for ending in FORBIDDEN_ENDINGS if ending in text]
    required = {'narration': counted['pass'],
                'timecodes': bool(spans) and monotonic and coverage,
                'hook': hook_pass,
                'callToAction': call_to_action,
                'ending': not forbidden}
    advisories = []
    if breaks < required_breaks:
        advisories.append('节奏中断 %d 处，原技能要求每 %d 秒一次（目标时长 %d 秒需约 %d 处）'
                          % (breaks, cadence, seconds, required_breaks))
    if not monotonic:
        advisories.append('时间码未按文稿顺序递增、重叠超过1秒或镜头时长不为正')
    if not coverage:
        advisories.append('时间码未从0秒连续覆盖目标时长（相邻段容差1秒；结束于 %s 秒，目标 %d 秒）'
                          % ('未知' if not spans else spans[-1][1], seconds))
    status = 'passed' if all(required.values()) else 'failed'
    return {'kind': 'script_check', 'skill': SKILL, 'mode': mode, 'status': status,
            'exitCode': 0 if status == 'passed' else 1,
            'sourceAuthority': AUTHORITY,
            'scriptPath': script.relative_to(paths.workspace).as_posix(),
            'scriptSha256': 'sha256:' + digest(script),
            'targetSeconds': seconds, 'targetCount': target, 'speed': SPEED,
            'tolerance': TOLERANCE,
            'narration': {'origin': origin, 'characters': len(narration),
                          'lines': len([line for line in narration.splitlines() if line.strip()]),
                          'check': counted, **narration_source},
            'timecodes': {'count': len(spans), 'spans': [[start, end] for start, end in spans],
                          'monotonic': monotonic, 'coverageSeconds': spans[-1][1] if spans else None,
                          'coversTarget': coverage},
            'hook': hook, 'rhythmBreaks': {'count': breaks, 'required': required_breaks,
                                           'cadenceSeconds': cadence},
            'callToAction': call_to_action, 'forbiddenEndings': forbidden,
            'required': required, 'advisories': advisories,
            'note': 'Duration is judged by the original wordcount.py; structural checks are '
                    'heuristics over the documented script format.'}


def execute(paths, request):
    if not isinstance(request, dict):
        raise ValueError('A structured video script request is required')
    mode = request.get('mode')
    if mode not in MODES:
        raise ValueError('Choose video script prepare or validate')
    return prepare(paths, request) if mode == 'prepare' else validate(paths, request)
