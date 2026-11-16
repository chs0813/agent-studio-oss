"""Render pristine original FX with explicit synthetic controls; no business approval."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from content_paths import digest
from video_runtime import tools

SDK = MODULES / 'vendor/skills/video-production/vendor/video-pipeline-sdk'


def run(arguments):
    reply = subprocess.run(arguments, check=True, capture_output=True, text=True, timeout=90)
    return reply.stdout


def fixture(root):
    project = root / 'fx'
    (project / 'src/fx').mkdir(parents=True)
    public = project / 'public'
    public.mkdir()
    originals = sorted((SDK / 'assets/fx').glob('*.tsx'))
    for source in originals:
        shutil.copyfile(source, project / 'src/fx' / source.name)
    names = [source.stem for source in originals if source.stem.startswith('Fx')]
    assert len(names) == 19
    imports = '\n'.join(f"import {{{name}}} from './fx/{name}';" for name in names)
    compositions = '\n'.join(f'<Composition id="{name}" component={{{name}}} width={{1920}} height={{1080}} fps={{30}} durationInFrames={{{510 if name == "FxMatch" else 300 if name == "FxBehindMask" else 150}}}/>' for name in names)
    (project / 'src/index.tsx').write_text("import React from 'react';import {Composition,registerRoot} from 'remotion';\n" + imports + '\nregisterRoot(()=> <>' + compositions + '</>);', encoding='utf-8')
    selected = tools('MOTION')
    proxy = public / 'proxy.mp4'
    run([selected['ffmpeg']['path'], '-v', 'error', '-f', 'lavfi', '-i',
         'testsrc2=size=320x180:rate=30:duration=90', '-vf', 'drawbox=x=140:y=30:w=50:h=140:color=0x40e080:t=fill',
         '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-pix_fmt', 'yuv420p', str(proxy)])
    literals = set()
    for source in originals:
        literals.update(re.findall(r"['\"]([^'\"\n]+\.(?:mp4|mp3|png))['\"]", source.read_text()))
    for value in sorted(literals):
        destination = public / value
        destination.parent.mkdir(parents=True, exist_ok=True)
        if value.endswith('.mp4') and destination != proxy:
            shutil.copyfile(proxy, destination)
        elif value.endswith('.mp3'):
            run([selected['ffmpeg']['path'], '-v', 'error', '-f', 'lavfi', '-i',
                 'sine=frequency=880:duration=0.25', '-af', 'afade=t=out:st=0.05:d=0.2', str(destination)])
        elif value.endswith('.png'):
            run([selected['ffmpeg']['path'], '-v', 'error', '-ss', '32.7', '-i', str(proxy), '-frames:v', '1', str(destination)])
    masks = public / 'masks'
    masks.mkdir()
    matte = Image.new('RGBA', (1920, 1080), (255, 255, 255, 0))
    ImageDraw.Draw(matte).rectangle([840, 180, 1139, 1019], fill=(255, 255, 255, 255))
    for frame in range(300):
        matte.save(masks / f'pa_{frame:04d}.png')
    (root / 'synthetic-inputs.md').write_text('''# Test controls only

All original FX source files are copied unchanged. Proxy/stock paths contain the same
90-second generated test pattern and green rectangle, not real licensed stock footage.
Named SFX are generated test tones, not Mixkit recordings. The mask sequence contains
300 explicit 1920x1080 RGBA control mattes matching the rectangle in composition
coordinates (the original component uses intrinsic CSS mask size); no RVM/person segmentation
model was installed or exercised. Original component captions/credits remain sample
text and do not establish fixture provenance or rights. No public publishing.
''', encoding='utf-8')
    return names


def exercise_original_fx(root, only):
    names = fixture(root)
    if only:
        requested = only.split(',')
        if len(set(requested)) != len(requested) or not set(requested).issubset(names):
            raise ValueError('Select real original FX component names')
        names = requested
    print(json.dumps({'case': str(root), 'components': names}), flush=True)
    results, failures = [], []
    for name in names:
        started = time.monotonic()
        try:
            reply = execute(root, {'operation': 'motion.render', 'renderer': 'remotion', 'projectPath': 'fx',
                'compositionId': name, 'fps': 30, 'quality': 'draft', 'outputPath': f'outputs/{name}.mp4',
                'topic': name + ' synthetic original-library control'})
            value = reply['value']
            assert value['audits']['browserErrors'] == []
            assert value['outputInfo']['width'] == 1920 and value['outputInfo']['height'] == 1080
            assert value['audits']['composition']['id'] == name
            for artifact in value['artifacts']:
                assert artifact['sha256'] == 'sha256:' + digest(root / artifact['path'])
            for path, sha in value['inputHashes'].items():
                assert digest(root / path) == sha
            run([value['runtimeTools']['ffmpeg']['path'], '-v', 'error', '-i', str(root / f'outputs/{name}.mp4'), '-f', 'null', '-'])
            cold = json.loads(run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(root),
                                  '--request', json.dumps({'operation': 'production.get', 'id': Path(value['recordPath']).stem})]))
            assert cold['value']['record']['value'] == value
            if name == 'FxBehindMask':
                check = execute(root, {'operation': 'videogates.run', 'frames': [{
                    'imagePath': f'outputs/{name}.preview.png', 'checks': [{
                        'name': 'foreground actually occludes behind glyphs', 'type': 'color',
                        'target': [64, 224, 128], 'dist': 40, 'min': 99500,
                        'region': [900, 300, 1100, 800]}]}], 'outputPath': 'outputs/foreground-check.json'})
                (root / 'foreground-check-result.json').write_text(json.dumps(check, ensure_ascii=False, indent=2))
                assert check['value']['gatesPassed'], check['value']['checks']
            (root / (name + '-result.json')).write_text(json.dumps(reply, ensure_ascii=False, indent=2), encoding='utf-8')
            results.append({'component': name, 'passed': True, 'seconds': round(time.monotonic() - started, 2),
                            'movie': f'outputs/{name}.mp4', 'preview': f'outputs/{name}.preview.png',
                            'artifactHashes': {a['path']: a['sha256'] for a in value['artifacts']},
                            'compositionFrames': value['audits']['composition']['durationInFrames'],
                            'semanticReview': 'unverified', 'masksAreSynthetic': name == 'FxBehindMask'})
            print(json.dumps(results[-1]), flush=True)
        except Exception as error:
            failure = {'component': name, 'passed': False, 'seconds': round(time.monotonic() - started, 2),
                       'error': str(error)}
            failures.append(failure)
            (root / (name + '-failure.json')).write_text(json.dumps(failure, ensure_ascii=False, indent=2), encoding='utf-8')
            print(json.dumps(failure, ensure_ascii=False), flush=True)
        (root / 'case-progress.json').write_text(json.dumps({'results': results, 'failures': failures}, ensure_ascii=False, indent=2))
    (root / 'case-sha256.json').write_text(json.dumps({p.relative_to(root).as_posix(): digest(p) for p in root.rglob('*') if p.is_file()}, indent=2) + '\n')
    print(json.dumps({'case': str(root), 'passed': len(results), 'failed': len(failures)}), flush=True)
    return 1 if failures else 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--only', help='Known component names for a diagnosed rework, comma-separated')
    args = parser.parse_args()
    parent = Path.home() / '.codex/.tmp/agent-studio-easel'
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='remotion-fx-', dir=parent) as directory:
        outcome = exercise_original_fx(Path(directory), args.only)
    print(json.dumps({'temporaryCaseRemoved': not Path(directory).exists()}), flush=True)
    return outcome


if __name__ == '__main__':
    raise SystemExit(main())
