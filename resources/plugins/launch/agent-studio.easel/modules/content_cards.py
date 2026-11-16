"""Original HTML card rendering and design audit under the existing content owner."""
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

from content_paths import digest, inside
from content_export_files import publish

VENDOR = Path(__file__).with_name('vendor')
STYLES = {'swiss', 'editorial', 'chinese-ink', 'cream', 'dopamine', 'luxe', 'journal', 'terminal', 'botanical'}


def audit(files, names):
    analyze = runpy.run_path(str(VENDOR / 'skills/card-design/scripts/card_audit.py'))['analyze']
    return [{**analyze(str(file)), 'file': name} for file, name in zip(files, names)]


def execute(paths, request):
    mode = request.get('mode')
    if request['operation'] != 'cards.run' or mode not in {'render', 'audit'}:
        raise ValueError('Choose card render or audit mode')
    if mode == 'audit':
        names = request.get('inputPaths')
        if not isinstance(names, list) or not 1 <= len(names) <= 9:
            raise ValueError('Audit one to nine workspace card images')
        files = [paths.workspace_file(name) for name in names]
        if any(not p.is_file() or p.suffix.lower() != '.png' for p in files):
            raise ValueError('Use existing workspace PNG card images')
        audits = audit(files, names)
        return {'kind': 'cards', 'mode': mode, 'status': 'passed' if all(a['pass'] for a in audits) else 'rejected', 'audits': audits, 'artifacts': []}
    variant, style, scale = request.get('variant'), request.get('style'), request.get('scale', 2)
    if variant not in {'quote', 'xiaohongshu', 'poster', 'comparison'} or style not in STYLES:
        raise ValueError('Choose quote, xiaohongshu, poster or comparison and one original design style')
    if type(scale) is not int or scale not in {1, 2}:
        raise ValueError('Use original device scale 1 or 2')
    size = request.get('size', 'xiaohongshu') if variant == 'comparison' else None
    if (size is not None and size not in {'xiaohongshu', 'weibo', 'wechat', 'auto'}) or (variant != 'comparison' and 'size' in request):
        raise ValueError('Platform size is supported only for comparison cards')
    source = paths.workspace_file(request['inputPath'])
    if not source.is_file() or source.suffix.lower() not in {'.html', '.htm'}:
        raise ValueError('Use existing workspace card HTML')
    output_name = request.get('outputDirectory')
    if not isinstance(output_name, str) or not output_name or Path(output_name).is_absolute():
        raise ValueError('Use a relative workspace output directory')
    destination = inside(paths.workspace, paths.workspace / output_name)
    if destination.exists() and not destination.is_dir():
        raise ValueError('Choose a workspace output directory')
    width, height = {'quote': (1600, 900), 'xiaohongshu': (1080, 1440), 'poster': (1080, 1920), 'comparison': (1080, 1440)}[variant]
    if variant == 'comparison':
        width, height = 1080, {'xiaohongshu': 1440, 'weibo': 1080, 'wechat': 1920, 'auto': 1440}[size]
    original_hash = digest(source)
    with tempfile.TemporaryDirectory(prefix='cards-', dir=paths.root) as folder:
        staging = Path(folder)
        command = [sys.executable, str(Path(__file__).with_name('card_render_workspace.py')), '--workspace', str(paths.workspace), '--html', str(source), '--width', str(width), '--height', str(height), '--scale', str(scale)]
        command += ['--full-page', '--out', str(staging / (variant + '.png'))] if variant != 'xiaohongshu' else ['--all', '.card', '--out-dir', str(staging), '--prefix', 'card']
        try:
            rendered = subprocess.run(command, text=True, capture_output=True, timeout=60)
        except subprocess.TimeoutExpired as exc:
            raise ValueError('Original card renderer timed out') from exc
        if rendered.returncode:
            raise ValueError('Original card renderer failed: ' + (rendered.stderr or rendered.stdout)[-1600:])
        files = sorted(staging.glob('*.png'))
        if not files or len(files) > 9 or (variant != 'xiaohongshu' and len(files) != 1):
            raise ValueError('Original renderer must produce one quote/poster or one to nine knowledge cards')
        from PIL import Image
        for file in files:
            with Image.open(file) as image:
                image.load()
                if image.width != width * scale or (image.height < height * scale if size == 'auto' else image.height != height * scale):
                    raise ValueError('Card dimensions differ from the original media specification; fix HTML layout')
        if digest(source) != original_hash:
            raise ValueError('Source HTML changed during card rendering')
        names = [str((destination / f.name).relative_to(paths.workspace)) for f in files]
        audits = audit(files, names)
        result = {'kind': 'cards', 'mode': mode, 'variant': variant, 'style': style, 'status': 'passed' if all(a['pass'] for a in audits) else 'rejected',
                  'inputPath': request['inputPath'], 'inputSha256': 'sha256:' + original_hash, 'audits': audits, 'artifacts': [], 'diagnostics': rendered.stderr[-2000:]}
        if size is not None:
            result['size'] = size
        if result['status'] == 'rejected':
            return result
        report = staging / 'audit.json'
        report.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        files.append(report)
        targets = [destination / f.name for f in files]
        if any(p.exists() or p.is_symlink() for p in targets):
            raise ValueError('Card output already exists; choose a new output directory')
        destination.mkdir(parents=True, exist_ok=True)
        inside(paths.workspace, destination, existing=True)
        publish(files, targets)
        result['artifacts'] = [{'path': str(p.relative_to(paths.workspace)), 'sha256': 'sha256:' + digest(p), 'bytes': p.stat().st_size, 'mediaType': 'image/png' if p.suffix == '.png' else 'application/json'} for p in targets]
        return result
