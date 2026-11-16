"""Workspace-bound note inputs and original text/metadata checks."""
import json
from pathlib import Path
import re
import subprocess
import sys

from content_paths import digest
from content_text import execute as text_operation
from xhs_note_video import issues as video_issues

ORIGINAL = Path(__file__).with_name('vendor') / 'skills/xhs-note-creator/scripts'


def file(paths, name, suffixes):
    source = paths.workspace_file(name)
    if not source.is_file() or source.suffix.lower() not in suffixes or source.stat().st_size > 2 * 1024 * 1024:
        raise ValueError('Use a bounded existing workspace note file')
    return source


def prepare(paths, request):
    meta_file = file(paths, request.get('metaPath'), {'.json'})
    draft = file(paths, request.get('draftPath'), {'.md'})
    hashes = {str(p.relative_to(paths.workspace)): digest(p) for p in [meta_file, draft]}
    meta = json.loads(meta_file.read_text(encoding='utf-8'))
    if not isinstance(meta, dict):
        raise ValueError('Note metadata must be an object')
    if meta.get('post_format', 'image') not in {'image', 'video'}:
        raise ValueError('Choose an original image or video note')
    cards = meta.get('cards', [])
    if not isinstance(cards, list) or any(not isinstance(card, dict) for card in cards):
        raise ValueError('Note cards must be structured objects')
    if any(card.get('synthesis_strategy', 'html_card') not in {'html_card', 'text_on_photo', 'collage'} for card in cards):
        raise ValueError('Choose an original image-note synthesis strategy')
    checked = subprocess.run([sys.executable, '-B', str(ORIGINAL / 'validate_meta.py'), str(meta_file)],
                             text=True, capture_output=True, timeout=15)
    body = draft.read_text(encoding='utf-8')
    stats = text_operation(paths, {'operation': 'text.count', 'text': body})['stats']
    issues = video_issues(meta)
    if not body.lstrip().startswith('## '):
        issues.append('Draft must begin at H2')
    if re.search(r'^#\s', body, flags=re.MULTILINE):
        issues.append('Original note draft must not contain H1')
    if '【插入图片】' in body:
        issues.append('Remove image placeholders from the draft')
    if not 2000 <= stats['social_count'] <= 4000:
        issues.append('Original long draft requires 2000-4000 social_count characters')
    check = {'exitCode': 0 if checked.returncode == 0 and not issues else 1,
             'diagnostics': (checked.stdout + checked.stderr + '\n' + '\n'.join(issues))[-4000:],
             'draftStats': stats}
    if any(digest(paths.workspace / name) != sha for name, sha in hashes.items()):
        raise ValueError('Note source changed during original text/metadata validation')
    return meta, draft, check, hashes


def references(paths, request, meta):
    names = request.get('referencePaths', [])
    if not isinstance(names, list) or len(names) > 20:
        raise ValueError('Use up to 20 workspace text reference files')
    files = [file(paths, name, {'.md', '.txt', '.json'}) for name in names]
    if len({p.name for p in files}) != len(files):
        raise ValueError('Reference filenames collide')
    summary = meta.get('references', {}).get('summary_file') if isinstance(meta.get('references', {}), dict) else None
    if summary and summary not in {'reference/' + p.name for p in files}:
        raise ValueError('Include the actual declared reference summary file')
    if any(p.name == 'checks.json' for p in files):
        raise ValueError('checks.json is reserved for original validation evidence')
    return files
