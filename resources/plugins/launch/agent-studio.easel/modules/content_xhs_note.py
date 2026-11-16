"""Original HTML and prepared-photo note bundles through existing publication owners."""
from datetime import datetime
import json
from pathlib import Path
import runpy
import shutil
import tempfile

import content_cards
from content_export_files import publish
from content_paths import digest, inside
from xhs_note_inputs import ORIGINAL, file, prepare, references
from xhs_note_images import prepare_images
from xhs_note_video import ANALYZER, summary as storyboard_summary
import content_material_intake


def execute(paths, request):
    if request.get('mode') == 'materials':
        return content_material_intake.execute(paths, request)
    if set(request) - {'operation', 'mode', 'metaPath', 'draftPath', 'inputPath', 'topic', 'style', 'scale', 'referencePaths', 'cardImagePaths'}:
        raise ValueError('Use registered note inputs')
    mode = request.get('mode')
    if request.get('operation') != 'xhs.run' or mode not in {'check', 'bundle'}:
        raise ValueError('Choose note check or bundle')
    meta, draft, text_check, hashes = prepare(paths, request)
    result = {'kind': 'xhs_note', 'mode': mode, 'status': 'passed' if text_check['exitCode'] == 0 else 'rejected',
              'textCheck': text_check, 'audits': [], 'artifacts': [], 'inputHashes': hashes,
              'sourceHashes': {name: digest(ORIGINAL / name) for name in ('validate_meta.py', 'normalize_slug.py')}}
    result['sourceHashes'].update({name: digest(content_cards.VENDOR / relative) for name, relative in
        [('render_card.py', 'shared/scripts/render_card.py'), ('card_audit.py', 'skills/card-design/scripts/card_audit.py')]})
    result['sourceHashes'].update({name: digest(Path(__file__).with_name(name)) for name in
                                  ['content_xhs_note.py', 'xhs_note_inputs.py', 'xhs_note_images.py', 'xhs_note_video.py']})
    if meta.get('post_format') == 'video':
        result['postFormat'] = 'video'
        result['sourceHashes']['analyze_material.py'] = digest(ANALYZER)
        if result['status'] == 'passed':
            result['storyboardCheck'] = storyboard_summary(meta)
    if result['status'] == 'rejected' or mode == 'check':
        return result
    photos, materials = prepare_images(paths, request, meta)
    html_slots = [index for index, photo in enumerate(photos) if photo is None]
    html = file(paths, request.get('inputPath'), {'.html', '.htm'}) if html_slots else None
    attached = references(paths, request, meta)
    for photo in [p for p in photos if p is not None] + materials:
        hashes[photo['sourcePath']] = photo['sourceSha256']
    for source in ([html] if html else []) + attached:
        hashes[str(source.relative_to(paths.workspace))] = digest(source)
    normalizer = runpy.run_path(str(ORIGINAL / 'normalize_slug.py'))
    now = datetime.now(normalizer['SHANGHAI'])
    topic = request.get('topic')
    if not isinstance(topic, str) or not topic.strip() or len(topic) > 160:
        raise ValueError('Provide a note topic')
    title = meta['title']
    destination = inside(paths.workspace, paths.workspace / 'outputs' / normalizer['normalize'](topic) /
                         now.strftime('%Y-%m-%d') / (normalizer['normalize'](title) + '_' + now.strftime('%Y%m%d%H%M')))
    if destination.exists() or destination.is_symlink():
        raise ValueError('Note output already exists; keep the original bundle')
    with tempfile.TemporaryDirectory(prefix='xhs-', dir=paths.root) as temporary:
        staging = Path(temporary)
        rendered = {'audits': [], 'artifacts': []}
        if html:
            rendered = content_cards.execute(paths, {'operation': 'cards.run', 'mode': 'render',
                'variant': 'xiaohongshu', 'style': request.get('style'), 'scale': request.get('scale', 2),
                'inputPath': request['inputPath'], 'outputDirectory': (staging / 'cards').relative_to(paths.workspace).as_posix()})
            if len(rendered['audits']) != len(html_slots):
                raise ValueError('Rendered card count differs from original metadata HTML slots')
            result['audits'] = [{**audit, 'file': (destination / 'images' / f'card_{index + 1}.png').relative_to(paths.workspace).as_posix()}
                                for index, audit in zip(html_slots, rendered['audits'])]
            if rendered['status'] == 'rejected':
                result['status'] = 'rejected'
                return result
        html_images = [paths.workspace / a['path'] for a in rendered['artifacts'] if a['mediaType'] == 'image/png']
        if len(html_images) != len(html_slots):
            raise ValueError('Rendered card count differs from original metadata HTML slots')
        if any(digest(paths.workspace / name) != sha for name, sha in hashes.items()):
            raise ValueError('Note source changed during rendering')
        images = []
        photo_checks = []
        remaining_html = iter(html_images)
        for index, photo in enumerate(photos):
            image = staging / (f'card_{index + 1}' + (photo['suffix'] if photo else '.png'))
            source = photo['source'] if photo else next(remaining_html)
            shutil.copyfile(source, image)
            if photo:
                if digest(image) != photo['sourceSha256']:
                    raise ValueError('Photo source changed while copying the note card')
                photo_checks.append({key: photo[key] for key in
                    ('strategy', 'sourcePath', 'sourceSha256', 'width', 'height', 'mediaType', 'sourceMaterialIds')})
                photo_checks[-1].update({'page': index + 1, 'file': (destination / 'images' / image.name).relative_to(paths.workspace).as_posix(),
                                        'semanticReview': 'unverified'})
            images.append(image)
        if photo_checks:
            result['photoChecks'] = photo_checks
        targets = [destination / 'images' / image.name for image in images]
        selected = {m['id']: 'reference/' + m['name'] for m in materials if 'id' in m}
        frame_refs = {ref: ['reference/' + m['name'] for m in materials if m.get('parentId') == ref] for ref in selected}
        if selected:
            meta = {**meta, 'materials': [{**m, 'path': selected[m['id']],
                                         **({'frames': frame_refs[m['id']]} if frame_refs[m['id']] else {})} if isinstance(m, dict) and m.get('id') in selected else m
                                         for m in meta['materials']]}
        meta = {**meta, 'images': ['images/' + p.name for p in images],
                'cover_image': 'images/' + images[0].name, 'word_count': text_check['draftStats']['social_count']}
        (staging / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        checks = {k: result[k] for k in ('textCheck', 'audits', 'inputHashes', 'sourceHashes')}
        if 'storyboardCheck' in result:
            checks.update(postFormat='video', storyboardCheck=result['storyboardCheck'])
        if photo_checks:
            checks['photoChecks'] = photo_checks
        (staging / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        draft_name = normalizer['normalize'](title, max_chars=30) + '.md'
        shutil.copyfile(draft, staging / draft_name)
        if digest(staging / draft_name) != hashes[draft.relative_to(paths.workspace).as_posix()]:
            raise ValueError('Draft changed while copying the note')
        reference_staging = staging / 'reference'
        reference_staging.mkdir()
        for source in attached:
            shutil.copyfile(source, reference_staging / source.name)
            if digest(reference_staging / source.name) != hashes[source.relative_to(paths.workspace).as_posix()]:
                raise ValueError('Reference changed while copying the note')
        for material in materials:
            copied = reference_staging / material['name']
            shutil.copyfile(material['source'], copied)
            if digest(copied) != material['sourceSha256']:
                raise ValueError('Selected material changed while copying the note')
        staged = [*images, staging / draft_name, staging / 'meta.json', staging / 'checks.json',
                  *[reference_staging / source.name for source in attached], *[reference_staging / m['name'] for m in materials]]
        targets += [destination / draft_name, destination / 'meta.json', destination / 'reference/checks.json',
                    *[destination / 'reference' / p.name for p in attached], *[destination / 'reference' / m['name'] for m in materials]]
        if any(digest(paths.workspace / name) != sha for name, sha in hashes.items()):
            raise ValueError('Note source changed before bundle publication')
        destination.mkdir(parents=True, exist_ok=False)
        try:
            for target in targets:
                target.parent.mkdir(parents=True, exist_ok=True)
                inside(paths.workspace, target.parent, existing=True)
            publish(staged, targets)
        except Exception:
            # The existing publisher removes only files it created; remove our empty container too.
            for folder in [destination / 'images', destination / 'reference', destination]:
                if folder.exists() and folder.is_dir() and not any(folder.iterdir()):
                    folder.rmdir()
            raise
        media = {'.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.md': 'text/markdown', '.txt': 'text/plain'}
        material_media = {m['name']: m['mediaType'] for m in materials}
        result.update({'title': title, 'outputDirectory': destination.relative_to(paths.workspace).as_posix(),
            'artifacts': [{'path': p.relative_to(paths.workspace).as_posix(), 'bytes': p.stat().st_size,
                'sha256': 'sha256:' + digest(p), 'mediaType': material_media.get(p.name) or media[p.suffix.lower()]} for p in targets]})
    return result
