"""Validate original scene/layout documents before their quality gates can claim a pass."""
import json
from pathlib import Path
import re

from content_paths import inside
from video_gate_inputs import file, image_file, number


def document(paths, value):
    target = file(paths, value)
    if target.stat().st_size > 1024 * 1024:
        raise ValueError('Gate document exceeds 1 MiB')
    return target, json.loads(target.read_text(encoding='utf-8'))


def items(value, label, maximum=100, empty=False):
    if not isinstance(value, list) or len(value) > maximum or not value and not empty:
        raise ValueError(label + ' requires a bounded nonempty list')
    if any(not isinstance(item, dict) for item in value):
        raise ValueError(label + ' entries must be objects')
    return value


def text(value, label, empty=False, maximum=2000):
    if not isinstance(value, str) or len(value) > maximum or not value and not empty:
        raise ValueError(label + ' requires bounded text')


def prepare(paths, request):
    result, authority = {}, []
    for key in ['timelinePath', 'layoutPath', 'duplicationPath', 'referencePath', 'matchPath']:
        if key in request:
            target, data = document(paths, request[key])
            result[key] = (target, data)
            authority.append(target)
    if 'timelinePath' in result:
        data = result['timelinePath'][1]
        if not isinstance(data, dict):
            raise ValueError('Timeline must be an object')
        scenes = items(data.get('scenes') or data.get('segments'), 'Timeline')
        for scene in scenes:
            number(scene.get('start'))
            number(scene.get('end'))
            if scene['end'] <= scene['start']:
                raise ValueError('Timeline scenes need positive duration')
    if 'layoutPath' in result:
        data = result['layoutPath'][1]
        if not isinstance(data, dict) or not isinstance(data.get('frame'), list) or len(data['frame']) != 2:
            raise ValueError('Layout needs frame width and height')
        for value in data['frame']:
            number(value, 1, 30_000)
        number(data.get('min_margin', 104), 0, 30_000)
        elements = items(data.get('elements'), 'Layout elements')
        names = []
        for element in elements:
            text(element.get('name'), 'Element name', maximum=160)
            names.append(element['name'])
            rect = element.get('rect')
            if not isinstance(rect, list) or len(rect) != 4:
                raise ValueError('Layout rectangle needs x/y/width/height')
            for value in rect[:2]:
                number(value, -1_000_000, 1_000_000)
            for value in rect[2:]:
                number(value, 0, 1_000_000)
                if value <= 0:
                    raise ValueError('Layout rectangle needs positive dimensions')
            if 'edge' in element and type(element['edge']) is not bool:
                raise ValueError('Layout edge declaration must be boolean')
        if len(set(names)) != len(names):
            raise ValueError('Layout element names must be unique')
        pairs = data.get('allow_overlap', [])
        if not isinstance(pairs, list) or len(pairs) > 100:
            raise ValueError('Layout overlap declarations exceed capacity')
        for pair in pairs:
            if (not isinstance(pair, list) or len(pair) != 2 or any(type(v) is not str for v in pair)
                    or pair[0] == pair[1] or any(v not in names for v in pair)):
                raise ValueError('Overlap declaration must name two distinct real elements')
    if 'duplicationPath' in result:
        data = result['duplicationPath'][1]
        if not isinstance(data, dict):
            raise ValueError('Duplication scenes must be an object')
        scenes = items(data.get('scenes'), 'Duplication scenes')
        for scene in scenes:
            if type(scene.get('id')) not in {int, str}:
                raise ValueError('Duplication scene needs an id')
            for card in items(scene.get('cards', []), 'Scene cards', empty=True):
                for key in ['slot', 'form', 'variant']:
                    if key in card and card[key] is not None:
                        text(card[key], 'Card ' + key, maximum=160)
            if 'transition' in scene and scene['transition'] is not None:
                text(scene['transition'], 'Transition', empty=True, maximum=160)
    if 'referencePath' in result:
        if 'duplicationPath' not in result:
            raise ValueError('Reference requires duplication scenes')
        data = result['referencePath'][1]
        if not isinstance(data, dict):
            raise ValueError('Mechanism reference must be an object')
        for entry in items(data.get('items'), 'Reference mechanisms', empty=True):
            text(entry.get('form'), 'Reference form', maximum=160)
            if 'style' in entry:
                text(entry['style'], 'Reference style', empty=True)
    if 'matchPath' in result:
        scenes = items(result['matchPath'][1], 'Material matching', maximum=50)
        value = request.get('clipsPath', result['matchPath'][0].parent.relative_to(paths.workspace).as_posix())
        if not isinstance(value, str) or not value or Path(value).is_absolute():
            raise ValueError('Clip directory must be workspace-relative')
        directory = inside(paths.workspace, paths.workspace / value, existing=True)
        if not directory.is_dir():
            raise ValueError('Clip directory must be a directory')
        result['clipsPath'] = directory
        ids = []
        for scene in scenes:
            text(scene.get('clip', ''), 'Material clip', empty=True, maximum=4096)
            text(scene.get('sub', ''), 'Material subtitle', empty=True)
            number(scene.get('clip_start', 0))
            number(scene.get('dur', 0), 0.001)
            if 'credit' in scene:
                text(scene['credit'], 'Material credit', empty=True)
            if request.get('matchSheet'):
                identifier = scene.get('scene', 'x')
                if type(identifier) not in {str, int} or not re.fullmatch(r'[a-zA-Z0-9_-]{1,60}', str(identifier)):
                    raise ValueError('Sheet scene ids must be safe file components')
                ids.append(str(identifier))
            clip = Path(scene.get('clip', ''))
            target = inside(paths.workspace, clip if clip.is_absolute() else directory / clip.name)
            if target.exists():
                if not target.is_file():
                    raise ValueError('Material clip must be a regular file')
                authority.append(target)
        if len(set(ids)) != len(ids):
            raise ValueError('Sheet scene ids must be unique')
    elif set(request) & {'clipsPath', 'matchSheet'}:
        raise ValueError('Clip directory or sheet requires matching scenes')
    if 'matchSheet' in request and type(request['matchSheet']) is not bool:
        raise ValueError('Match sheet flag must be boolean')
    if 'transitionPairs' in request:
        pairs = request['transitionPairs']
        if not isinstance(pairs, list) or not 1 <= len(pairs) <= 20:
            raise ValueError('Provide 1 to 20 transition image pairs')
        result['transitionPairs'] = []
        for pair in pairs:
            if not isinstance(pair, list) or len(pair) != 2:
                raise ValueError('Transition pair requires two images')
            images = [image_file(paths, value) for value in pair]
            result['transitionPairs'].append(images)
            authority.extend(images)
    return result, authority
