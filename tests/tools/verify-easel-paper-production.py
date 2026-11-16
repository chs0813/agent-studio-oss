"""Read-only verification of original-paper artifacts, actual speech and page timing."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import unicodedata

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from media_tool_selection import executable


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def words(text):
    return ''.join(c for c in unicodedata.normalize('NFKC', text) if c.isalnum()).lower()


def subtitles(path):
    text = path.read_text(encoding='utf-8-sig')
    pattern = r'(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*\n(.*?)(?=\n\s*\n|\Z)'
    rows = []
    for match in re.finditer(pattern, text, re.S):
        values = list(map(int, match.groups()[:8]))
        start, end = [v[0]*3600 + v[1]*60 + v[2] + v[3]/1000 for v in (values[:4], values[4:])]
        assert 0 <= start < end, 'Invalid original subtitle timing'
        rows.append((start, end, match.group(9)))
    assert rows, 'Real speech subtitle events are required'
    return rows


def verify(workspace):
    root = workspace.resolve(strict=True)

    def file(name):
        path = (root / name).resolve(strict=True)
        assert path.is_relative_to(root) and path.is_file() and path.stat().st_size, name
        return path

    def read(name):
        return json.loads(file(name).read_text())

    report = read('report.json')
    source = read('inputs/source.json')
    assert source['syntheticInput'] is False
    assert sha(file('inputs/paper.pdf')) == source['pdfSha256']
    assert sha(file('outputs/faster-rcnn/assets/paper.pdf')) == source['pdfSha256']
    library = read(report['libraryPath'])
    assert 'Faster R-CNN' in library['meta']['title']
    assert str(library['meta']['arxiv_id']).startswith('1506.01497')
    assert 0 < len(library['one_liner']) <= 40
    assert 0 < len(library['contributions']) <= 3
    for key in ['hook', 'problem', 'prior_gap', 'results', 'limitations', 'takeaway', 'terms']:
        assert library[key], 'Missing original distillation field: ' + key
    assert all(library['method'][key] for key in ['idea', 'how', 'analogy'])
    assert 2 <= len(library['key_figures']) <= 4
    originals = read('inputs/figure-source.json')['records']
    for figure in library['key_figures']:
        relative = Path(figure['path'])
        assert 'figures' in relative.parts and figure['plain'] and figure['why_matters']
        actual = file('outputs/faster-rcnn/assets/' + relative.as_posix())
        record = next(item for item in originals if item['path'] == actual.name)
        assert sha(actual) == record['sha256'], 'The original scientific figure changed'
    evidence = read(report['evidencePath'])
    library_hash = sha(file(report['libraryPath']))
    assert evidence['paperSha256'] == source['pdfSha256']
    assert all(evidence[key] == library_hash for key in
               ['librarySha256', 'articleLibrarySha256', 'videoLibrarySha256'])
    article = file(report['articlePath']).read_text()
    assert len(re.findall(r'[\u4e00-\u9fff]', article)) >= 700
    images = re.findall(r'!\[[^\]]*\]\(([^)]+)\)', article)
    assert len(images) >= 2
    assert all((file(report['articlePath']).parent / name).resolve().is_file() for name in images)
    assets = 'outputs/faster-rcnn/assets/'
    plan = read(assets + 'slide-plan.json')
    assert plan['size'] == '1920x1080' and len(plan['slides']) == 8
    assert sum(bool(slide.get('figure')) for slide in plan['slides']) >= 3
    timeline = evidence['timeline']
    assert len(timeline) == 8
    all_events, cursor = [], 0.0
    for index, (row, slide) in enumerate(zip(timeline, plan['slides'])):
        assert abs(row['start'] - cursor) < .002
        assert abs(row['end'] - row['start'] - row['duration']) < .002
        narration = file(row['narrationPath']).read_text()
        assert words(narration) == words(slide['narration'])
        events = subtitles(file(row['subtitlePath']))
        assert words(''.join(event[2] for event in events)) == words(narration)
        assert events[-1][1] <= row['duration'] + .15
        data = json.loads(subprocess.check_output([executable('ffprobe'), '-v', 'error',
            '-show_format', '-of', 'json', str(file(row['voicePath']))], text=True))
        assert abs(float(data['format']['duration']) - row['duration']) < .05
        all_events.extend((a + cursor, b + cursor, text) for a, b, text in events)
        file(row['slidePath'])
        cursor = row['end']
    merged = subtitles(file(assets + 'narration.srt'))
    assert len(merged) == len(all_events)
    assert all(abs(a[0]-b[0]) < .002 and abs(a[1]-b[1]) < .002 and
               words(a[2]) == words(b[2]) for a, b in zip(merged, all_events))
    requests = [call['request'] for call in evidence['calls']]
    assert sum(r['operation'] == 'tts.run' for r in requests) == 8
    assert all(r['parameters']['engine'] == 'edge' for r in requests if r['operation'] == 'tts.run')
    compose = next(r for r in requests if r['operation'] == 'shortvideo.run')
    assert compose['parameters']['imageMotion'] == 'static'
    assert compose['parameters']['subtitleDelivery'] == 'burn'
    assert all(abs(shot['duration']-row['duration']) < .002 and shot['motion'] == 'static'
               for shot, row in zip(compose['shots'], timeline))
    video = json.loads(subprocess.check_output([executable('ffprobe'), '-v', 'error',
        '-show_format', '-show_streams', '-of', 'json', str(file(report['videoPath']))], text=True))
    duration = float(video['format']['duration'])
    assert 120 <= duration <= 240 and abs(duration - cursor) < .75
    assert any(s['codec_type'] == 'audio' for s in video['streams'])
    assert any(s['codec_type'] == 'video' and s['width'] == 1920 and s['height'] == 1080
               for s in video['streams'])
    for name in report['artifactPaths']:
        file(name)
    return {'status':'passed', 'scientificInput':True, 'sharedLibrarySha256':library_hash,
            'speechSegments':8, 'subtitleEvents':len(merged), 'durationSeconds':duration,
            'artifacts':len(report['artifactPaths']), 'visualAndScientificReviewRequired':True}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(verify(args.workspace), ensure_ascii=False))
