"""Original video storyboard bounds and portable selected media, not movie production."""
import json
import math
from pathlib import Path
import runpy
import subprocess

from content_paths import digest
from video_runtime import tools

ANALYZER = Path(__file__).with_name('vendor') / 'skills/xhs-note-creator/scripts/analyze_material.py'
MEDIA = {'.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
         '.avi': 'video/x-msvideo', '.mkv': 'video/x-matroska', '.webm': 'video/webm',
         '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
         '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.md': 'text/markdown', '.txt': 'text/plain',
         '.rtf': 'application/rtf', '.html': 'text/html', '.htm': 'text/html',
         '.json': 'application/json', '.csv': 'text/csv'}


def issues(meta):
    if meta.get('post_format', 'image') != 'video':
        return []
    shots = meta.get('shots')
    if not isinstance(shots, list) or not 6 <= len(shots) <= 12 or any(not isinstance(s, dict) for s in shots):
        return ['Original video note requires 6-12 structured shots']
    failures = []
    durations = []
    for index, shot in enumerate(shots, 1):
        if type(shot.get('index')) is not int or shot['index'] != index:
            failures.append('Video shot indices must follow their 1-based document order')
        seconds = shot.get('duration_sec')
        if type(seconds) not in (int, float) or not math.isfinite(seconds) or not 2 <= seconds <= 8:
            failures.append('Original video shots require finite 2-8 second durations')
        else:
            durations.append(seconds)
        for key, maximum in [('narration', 30), ('on_screen_text', 15), ('visual', None)]:
            value = shot.get(key)
            if not isinstance(value, str) or not value.strip() or (maximum and len(value) > maximum):
                failures.append('Provide original shot text: ' + key)
        ref = shot.get('material_ref')
        if ref is not None and (not isinstance(ref, str) or not ref.strip()):
            failures.append('Video material_ref must be a nonempty material ID when supplied')
    if len(durations) == len(shots) and not 15 <= sum(durations) <= 90:
        failures.append('Original video storyboard requires 15-90 seconds in total')
    return failures


def summary(meta):
    return {'shotCount': len(meta['shots']), 'durationSeconds': sum(s['duration_sec'] for s in meta['shots']),
            'semanticReview': 'unverified'}


def material_info(paths, material):
    kind = material.get('kind')
    if kind == 'image':
        from xhs_note_images import image_info
        return image_info(paths, material.get('path'))
    source = paths.workspace_file(material.get('path'))
    original = runpy.run_path(str(ANALYZER))
    if not source.is_file() or kind not in {'text', 'video', 'audio'} or original['classify'](source) != kind:
        raise ValueError('Selected storyboard material must match its original media kind')
    sha = digest(source)
    if kind == 'text':
        if source.stat().st_size > 2 * 1024 * 1024:
            raise ValueError('Use a bounded storyboard text reference')
        source.read_text(encoding='utf-8')
    else:
        selected = tools()
        try:
            observed = subprocess.run([selected['ffprobe']['path'], '-v', 'error', '-show_streams',
                '-show_format', '-of', 'json', str(source)], text=True, capture_output=True, timeout=30, check=True)
            info = json.loads(observed.stdout)
            duration = float(info.get('format', {}).get('duration', 0))
            if not math.isfinite(duration) or duration <= 0 or not any(s.get('codec_type') == kind for s in info.get('streams', [])):
                raise ValueError('Storyboard material has no actual nonempty ' + kind + ' stream')
            formats = set(info.get('format', {}).get('format_name', '').split(','))
            suffix = source.suffix.lower()
            container = ('mov' if suffix in {'.mp4', '.mov', '.m4v', '.m4a'} else
                         'matroska' if suffix in {'.mkv', '.webm'} else suffix[1:])
            if container not in formats:
                raise ValueError('Storyboard media container differs from its declared file extension')
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, json.JSONDecodeError) as error:
            raise ValueError('Storyboard material could not be inspected') from error
    if digest(source) != sha:
        raise ValueError('Storyboard material changed during inspection')
    return {'source': source, 'sourcePath': source.relative_to(paths.workspace).as_posix(),
            'sourceSha256': sha, 'suffix': source.suffix.lower(), 'mediaType': MEDIA[source.suffix.lower()]}
