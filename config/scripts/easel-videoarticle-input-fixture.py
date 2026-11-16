"""Build an explicitly synthetic lecture input from existing shared TTS and host media tools."""
import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from media_fonts import resolve_font
from image_ops import _CN_FONT_CANDIDATES
from video_runtime import tools
from PIL import Image, ImageDraw, ImageFont

TEXT = '今天分享小厨房收纳的三个步骤。第一步，按使用频率挑出常用工具。第二步，安排挂钩时留些空隙，方便拿取。第三步，安装前核对墙面条件和产品承重说明。先从一件工具开始整理。'
SCENES = [('第1步：挑出常用工具', '按使用频率分组，先从一件开始', '#17324d'),
          ('第2步：挂钩之间留空隙', '方便拿取，不急着挂满', '#244635'),
          ('第3步：检查安装条件', '核对墙面条件和产品承重说明', '#583129')]


def prepare(workspace, prior_result=None):
    workspace = workspace.resolve(strict=True)
    folder = workspace / 'outputs/source'
    folder.mkdir(parents=True, exist_ok=True)
    if prior_result:
        speech = json.loads(prior_result.read_text())['value']
    else:
        request = {'operation': 'tts.run', 'mode': 'speak', 'text': TEXT,
                   'outputPath': 'outputs/source/narration.mp3',
                   'parameters': {'engine': 'edge', 'voice': 'zh-CN-XiaoxiaoNeural'}}
        result = subprocess.run([sys.executable, '-B', str(MODULES/'content_bridge.py'),
            '--workspace', str(workspace)], input=json.dumps(request), text=True,
            capture_output=True, check=True, timeout=120)
        speech = json.loads(result.stdout)['value']
    audio = folder / 'narration.mp3'
    assert audio.is_file() and speech['status'] == 'passed'
    assert 'sha256:' + hashlib.sha256(audio.read_bytes()).hexdigest() == speech['artifacts'][0]['sha256']
    duration = speech['outputInfo']['duration_sec']
    assert 3 < duration < 120
    font = resolve_font(_CN_FONT_CANDIDATES)
    title_font, body_font = ImageFont.truetype(font, 34), ImageFont.truetype(font, 26)
    for i, (title, body, color) in enumerate(SCENES, 1):
        path = folder / f'scene-{i}.png'
        assert not path.exists(), 'Fixture inputs must not overwrite earlier outputs'
        image = Image.new('RGB', (640, 360), color)
        draw = ImageDraw.Draw(image)
        draw.text((36, 90), title, font=title_font, fill='white')
        draw.text((36, 175), body, font=body_font, fill='white')
        draw.text((36, 295), '隔离合成验收输入', font=body_font, fill='#c9d6dc')
        image.save(path)
    playlist = folder / 'scenes.txt'
    playlist.write_text(''.join(f'file scene-{i}.png\nduration {duration/3:.6f}\n'
                              for i in range(1, 4)) + 'file scene-3.png\n')
    runtime = tools('VIDEO')
    video = folder / 'source.mp4'
    assert not video.exists()
    args = [runtime['ffmpeg']['path'], '-hide_banner', '-nostdin', '-f', 'concat',
            '-safe', '0', '-i', str(playlist), '-i', str(audio), '-t', str(duration),
            '-r', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', str(video)]
    subprocess.run(args, check=True, capture_output=True, timeout=60)
    data = {'syntheticInput': True, 'naturalSpeechQualityValidated': False,
            'knownText': TEXT, 'duration': duration, 'speechResult': speech,
            'sceneIntervals': [{'index': i+1, 'start': duration*i/3, 'end': duration*(i+1)/3,
                                'title': item[0]} for i,item in enumerate(SCENES)],
            'videoSha256': hashlib.sha256(video.read_bytes()).hexdigest(),
            'runtimeTools': runtime, 'font': font, 'command': args}
    (folder / 'source.json').write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n')
    return folder


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace', type=Path, required=True)
    parser.add_argument('--prior-result', type=Path)
    args = parser.parse_args()
    print(prepare(args.workspace, args.prior_result))
