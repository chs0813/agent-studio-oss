"""Acceptance fixture only: consume an actual Agent script using original Easel owners."""
import hashlib
import html
import json
import re
import subprocess
import sys
from pathlib import Path

workspace = Path(sys.argv[1]).resolve()
config = json.loads((workspace / 'topic-source.json').read_text())


def call(operation, **fields):
    completed = subprocess.run(
        [config['python'], config['bridge'], '--workspace', str(workspace)],
        input=json.dumps({'operation': operation, **fields}),
        text=True, capture_output=True, timeout=300,
    )
    if completed.returncode:
        raise RuntimeError(completed.stderr[-1600:])
    result = json.loads(completed.stdout)
    if result.get('module') != 'easel.content' or not isinstance(result.get('value'), dict):
        raise RuntimeError('Original content owner did not accept the operation')
    return result['value']


def save(name, value):
    (workspace / name).write_text(json.dumps(value, ensure_ascii=False, indent=2))


def read_content_result(name):
    result = json.loads((workspace / name).read_text())
    if isinstance(result, str):
        result = json.loads(result)
    if not isinstance(result, dict) or result.get('module') != 'easel.content':
        raise RuntimeError('A real content tool envelope is required: ' + name)
    return result['value']


if sys.argv[2] == 'prepare':
    script = call('script.run', mode='prepare', topic=config['topic'], targetSeconds=20,
                  platform='视频号', keyPoints='关掉通知、只做一件事、设定计时器')
    video = call('skills.prepare', name='auto-short-video',
                 input='主题：' + config['topic'] + '。已确认1280x720横版、20秒。'
                       '使用原图卡生成画面；原edge配音与SRT；无BGM；不对外发布。')
    (workspace / 'prepared-topic-task.md').write_text(video['prompt'] + '\n\n' + script['prompt'])
    save('prepared-topic-result.json', {'video': video, 'script': script})
elif sys.argv[2] == 'stage':
    check = call('script.run', mode='validate', scriptPath='outputs/topic/script.md',
                 targetSeconds=20)
    save('script-check.json', check)
    if check['status'] != 'passed':
        raise RuntimeError('Original script judge rejected the actual Agent script: ' +
                           json.dumps(check, ensure_ascii=False))
    script_text = (workspace / 'outputs/topic/script.md').read_text()
    narration = '\n'.join(re.findall(r'^\s*(?:口播|旁白|narration)\s*[:：]\s*(.+?)\s*$',
                                      script_text, re.MULTILINE))
    if not narration.strip():
        raise RuntimeError('The actual script has no narration')
    assets = workspace / 'outputs/topic/assets'
    assets.mkdir(parents=True, exist_ok=True)
    (assets / 'narration.txt').write_text(narration)
    board = json.loads((assets / 'storyboard.json').read_text())
    if not isinstance(board.get('shots'), list) or len(board['shots']) != 3:
        raise RuntimeError('The Agent must deliver three storyboard shots')
    requests = []
    style = ((workspace / 'card-template.html').read_text().split('</head>')[0] +
             '<style>.quote{display:flex;flex-direction:column;justify-content:space-between}'
             '.quote h1,.quote section,.quote aside,.quote footer{margin:0}</style></head>')
    for index, shot in enumerate(board['shots']):
        for field in ['heading', 'detail']:
            if not isinstance(shot.get(field), str) or not shot[field].strip():
                raise RuntimeError('Storyboard text is required')
        name = 'outputs/topic/assets/shot-%d.html' % (index + 1)
        markup = (style + '<body><article class="card quote"><header>FOCUS / ' +
                  html.escape(config['topic']) + '</header><h1>' +
                  str(index + 1).zfill(2) + ' /<br>' + html.escape(shot['heading']) + '</h1><section>' +
                  html.escape(shot['detail']).replace('，', '，<br>') + '</section><aside>' +
                  '从今天的一个小动作开始，让注意力回到真正重要的事情。' +
                  '</aside><footer>Agent Studio · Easel / 深度工作</footer></article></body></html>')
        (workspace / name).write_text(markup)
        requests.append({'mode': 'render', 'variant': 'quote', 'inputPath': name,
                         'outputDirectory': 'outputs/topic/assets/shot-%d' % (index + 1),
                         'style': 'swiss', 'scale': 1})
    save('media-requests.json', {'cards': requests,
         'speech': {'mode': 'speak', 'textPath': 'outputs/topic/assets/narration.txt',
                    'outputPath': 'outputs/topic/assets/narration.mp3',
                    'subtitlePath': 'outputs/topic/assets/narration.srt',
                    'parameters': {'engine': 'edge', 'voice': 'zh-CN-XiaoxiaoNeural', 'rate': '-10%'}}})
elif sys.argv[2] == 'assemble':
    assets = workspace / 'outputs/topic/assets'
    rendered = []
    for index in range(3):
        result = read_content_result('card-%d-result.json' % (index + 1))
        pictures = [a for a in result['artifacts'] if a['mediaType'] == 'image/png']
        if result['status'] != 'passed' or len(pictures) != 1:
            raise RuntimeError('The original card audit did not pass')
        rendered.append(pictures[0]['path'])
    speech = read_content_result('speech-result.json')
    duration = speech['outputInfo']['duration_sec']
    if duration <= 0 or not (assets / 'narration.srt').read_text().strip():
        raise RuntimeError('Original speech and subtitles are required')
    shots = [{'imagePath': path, 'duration': duration / 3, 'motion': 'static'}
             for path in rendered]
    save('assemble-request.json', {'mode': 'assemble', 'size': '1280x720', 'shots': shots,
         'narrationPath': 'outputs/topic/assets/narration.mp3',
         'subtitlePath': 'outputs/topic/assets/narration.srt',
         'parameters': {'subtitleDelivery': 'burn', 'imageMotion': 'static'},
         'outputPath': 'outputs/workflow-final.mp4', 'topic': config['topic']})
else:
    video = read_content_result('module-result.json')
    recovered = call('production.get', id=Path(video['recordPath']).stem)
    if recovered['record']['value'] != video:
        raise RuntimeError('Restarted content process did not recover the original production record')
    entry = call('schedule.create', title=config['topic'], date='2026-10-07', platform='视频号',
                 status='draft', note='发布前准备；未授权发布。outputs/workflow-final.mp4')
    save('schedule-result.json', entry)
    preflight = call('schedule.check', id=entry['entry']['id'])
    save('publish-preflight.json', preflight)
    save('topic-chain.json', {'scriptAccepted': True, 'cardCount': 3,
                            'speechEngine': 'edge', 'subtitleDelivery': 'burn',
                            'bgm': 'omitted_optional', 'externalPublished': False,
                            'productionRecovered': True,
                            'generatedSha256': hashlib.sha256(
                                (workspace / 'outputs/workflow-final.mp4').read_bytes()).hexdigest()})
