"""Ordered prepared photo cards and portable selected image references."""
from pathlib import Path

from content_paths import digest
from xhs_note_video import material_info

FORMATS = {'PNG': ('.png', 'image/png'), 'JPEG': ('.jpg', 'image/jpeg'), 'WEBP': ('.webp', 'image/webp')}


def image_info(paths, name, *, card=False):
    from PIL import Image
    source = paths.workspace_file(name)
    if not source.is_file():
        raise ValueError('Use an existing workspace image')
    sha = digest(source)
    try:
        with Image.open(source) as image:
            if image.format not in FORMATS or getattr(image, 'n_frames', 1) != 1:
                raise ValueError('Use a static PNG, JPEG or WEBP image')
            width, height = image.size
            if Image.MAX_IMAGE_PIXELS is not None and width * height > Image.MAX_IMAGE_PIXELS:
                raise ValueError('Image exceeds the configured Pillow pixel budget')
            if card and width * 4 != height * 3:
                raise ValueError('Prepared photo cards must be exactly 3:4')
            suffix, media = FORMATS[image.format]
            image.verify()
        with Image.open(source) as image:
            image.load()
    except (OSError, Image.DecompressionBombError) as error:
        raise ValueError('Image header or decoded pixels are invalid') from error
    if digest(source) != sha:
        raise ValueError('Image source changed during validation')
    return {'source': source, 'sourcePath': source.relative_to(paths.workspace).as_posix(),
            'sourceSha256': sha, 'width': width, 'height': height, 'suffix': suffix, 'mediaType': media}


def prepare_images(paths, request, meta):
    cards = meta.get('cards', [])
    video = meta.get('post_format') == 'video'
    if video and (len(cards) != 1 or cards[0].get('type') != 'cover'):
        raise ValueError('A video storyboard bundle requires one actual cover card')
    slots = request.get('cardImagePaths', [None] * len(cards))
    if not isinstance(slots, list) or len(slots) != len(cards):
        raise ValueError('Photo slot count differs from metadata card count')
    prepared = []
    selected_ids = []
    for card, slot in zip(cards, slots):
        strategy = card.get('synthesis_strategy', 'html_card')
        if (strategy == 'html_card') != (slot is None):
            raise ValueError('Card image slot must match its synthesis strategy')
        refs = card.get('material_refs', []) if 'cardImagePaths' in request or video else []
        if not isinstance(refs, list) or len(refs) > 36 or any(not isinstance(ref, str) or not ref for ref in refs):
            raise ValueError('Photo material references must be IDs')
        for ref in refs:
            if ref not in selected_ids:
                selected_ids.append(ref)
        if slot is None:
            prepared.append(None)
            continue
        if not isinstance(slot, str) or not slot or Path(slot).is_absolute() or '\\' in slot or ':' in slot or '..' in slot.split('/'):
            raise ValueError('Use relative workspace photo card paths')
        prepared.append({**image_info(paths, slot, card=True), 'strategy': strategy, 'sourceMaterialIds': refs})
    if video:
        for shot in meta['shots']:
            ref = shot.get('material_ref')
            if ref is not None and ref not in selected_ids:
                selected_ids.append(ref)
    # Original collage uses at most four photos per card; keep the export/result contract bounded.
    if len(selected_ids) > 36:
        raise ValueError('Use at most 36 selected image materials in a nine-card note')
    materials = meta.get('materials', [])
    copied = []
    frame_count = 0
    for ref in selected_ids:
        matches = [m for m in materials if isinstance(m, dict) and m.get('id') == ref] if isinstance(materials, list) else []
        if len(matches) != 1 or (not video and matches[0].get('kind') != 'image'):
            raise ValueError('Each selected material ID must resolve to one workspace material')
        if ref in [r for card in cards for r in card.get('material_refs', [])] and matches[0].get('kind') != 'image':
            raise ValueError('Cover card materials must be images')
        info = material_info(paths, matches[0])
        number = len(copied) + 1
        copied.append({**info, 'id': ref, 'name': f'material-{number}' + info['suffix']})
        if video and matches[0].get('kind') == 'video' and 'frames' in matches[0]:
            frames = matches[0]['frames']
            if not isinstance(frames, list):
                raise ValueError('Use actual intake frame paths for a selected video')
            frame_count += len(frames)
            if frame_count > 300:
                raise ValueError('This note retains at most 300 total video frames; split the source batch')
            for index, name in enumerate(frames, 1):
                frame = image_info(paths, name)
                copied.append({**frame, 'parentId': ref, 'name': f'material-{number}-frame-{index}' + frame['suffix']})
    return prepared, copied
