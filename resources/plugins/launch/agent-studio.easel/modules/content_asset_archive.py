"""Original date/platform/type organization with retained-reference protection."""
import hashlib
import json
import os
from pathlib import Path

from content_asset_catalogue import scan
from content_paths import atomic_json, digest, inside
from vendor import assets as original


def production_paths(paths):
    root = paths.workspace / 'outputs' / 'production-records'
    protected = set()
    if not root.exists():
        return protected
    root = inside(paths.workspace, root, existing=True)

    def protect(raw):
        if isinstance(raw, str):
            protected.add(inside(paths.workspace, paths.workspace / raw).as_posix())

    def references(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key == 'path' or key.endswith('Path'):
                    protect(child)
                elif key == 'paths' or key.endswith('Paths'):
                    for raw in child if isinstance(child, list) else []:
                        protect(raw)
                elif key == 'expectedOutputs' and isinstance(child, dict):
                    for raw in child.values():
                        protect(raw)
                elif key == 'inputHashes':
                    if not isinstance(child, dict):
                        raise ValueError('Production input hashes are invalid; files were preserved')
                    for raw in child:
                        protect(raw)
                references(child)
        elif isinstance(value, list):
            for child in value:
                references(child)

    for raw in root.glob('*.json'):
        path = inside(paths.workspace, raw, existing=True)
        if path.stat().st_size > 4 * 1024 * 1024:
            raise ValueError('Production record cannot be verified before asset organization')
        protected.add(path.as_posix())
        record = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(record, dict):
            raise ValueError('Production record is invalid; files were preserved')
        value = record.get('value', {})
        if isinstance(value, dict):
            # Host executables and external auxiliary dependencies are evidence, not assets.
            auxiliary = value.get('auxiliaryFiles', [])
            if not isinstance(auxiliary, list):
                raise ValueError('Production auxiliary metadata is invalid; files were preserved')
            for item in auxiliary:
                if isinstance(item, dict) and isinstance(item.get('path'), str):
                    path = Path(item['path'])
                    if not path.is_absolute() or path.resolve().is_relative_to(paths.workspace):
                        protect(item['path'])
            references({key: child for key, child in value.items()
                        if key not in {'runtimeTools', 'runtimeModel', 'modelAvailability',
                                       'auxiliaryFiles'}})
        else:
            references(value)
    return protected


def execute(paths, request, index_path, data, asset_kind):
    root = inside(paths.workspace, paths.workspace / 'outputs', existing=True)
    scope = inside(root, root / request.get('path', '.'), existing=True)
    apply = request.get('apply', False)
    if not isinstance(apply, bool):
        raise ValueError('Archive apply must be boolean')
    verified = request.get('_referenceCheckVerified') is True
    if apply and not verified:
        raise ValueError('Physical organization requires the original host retained-reference check')
    protected = production_paths(paths)
    raw_protected = request.get('_protectedPaths', [])
    if not isinstance(raw_protected, list):
        raise ValueError('Invalid retained artifact protection')
    for raw in raw_protected:
        if not isinstance(raw, str):
            raise ValueError('Invalid retained artifact path')
        protected.add(inside(root, paths.workspace / raw).as_posix())
    # A file reached through an existing alias must keep that alias usable.
    for raw in original.iter_files(str(root)):
        if Path(raw).is_symlink():
            protected.add(inside(root, Path(raw), existing=True).as_posix())
    records = scan(paths, index_path, data, asset_kind, persist=False)
    items = []
    for record in records:
        source = inside(root, paths.workspace / record['path'], existing=True)
        if source != scope and not source.is_relative_to(scope):
            continue
        target = inside(root, root / record['date'] / record['platform'] /
                        record['assetType'] / source.name)
        first = source.relative_to(root).parts[0]
        if source.as_posix() in protected or source.is_relative_to(root / 'production-records'):
            status = 'protected'
        elif original.DATE_RE.fullmatch(first.replace('-', '')):
            status = 'skip_organized'
        elif source == target:
            status = 'skip_same_path'
        elif target.exists():
            identical = target.is_file() and target.stat().st_size == record['byteLength'] and (
                'sha256:' + digest(target) == record['sha256'])
            status = 'skip_identical' if identical else 'conflict'
        else:
            status = 'move'
        items.append({'id': record['id'], 'sourcePath': record['path'],
                      'targetPath': target.relative_to(paths.workspace).as_posix(),
                      'sha256': record['sha256'], 'byteLength': record['byteLength'],
                      'status': status})
    reference_check = 'verified' if verified else 'unavailable'
    manifest = {'scope': scope.relative_to(root).as_posix(),
                'referenceCheck': reference_check, 'items': items}
    plan_hash = 'sha256:' + hashlib.sha256(json.dumps(
        manifest, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    if apply and request.get('expectedPlanHash') != plan_hash:
        raise ValueError('Archive plan changed; inspect a new preview before applying')
    planned = sum(item['status'] == 'move' for item in items)
    moved, failures = 0, []
    by_id = {record['id']: record for record in records}
    if apply:
        for item in items:
            if item['status'] != 'move':
                continue
            source = inside(root, paths.workspace / item['sourcePath'], existing=True)
            target = inside(root, paths.workspace / item['targetPath'])
            committed, linked = False, False
            try:
                if 'sha256:' + digest(source) != item['sha256']:
                    raise ValueError('Source bytes changed; file was preserved')
                target.parent.mkdir(parents=True, exist_ok=True)
                target = inside(root, target)
                os.link(source, target)
                linked = True
                if 'sha256:' + digest(target) != item['sha256']:
                    raise ValueError('Source bytes changed during organization')
                record = {**by_id[item['id']], 'path': item['targetPath']}
                assets = [record if e['id'] == record['id'] else e for e in data['assets']]
                if not any(e['id'] == record['id'] for e in data['assets']):
                    assets.append(record)
                next_data = {**data, 'assets': assets}
                atomic_json(index_path, next_data)
                committed = True
                source.unlink()
                data = next_data
                moved += 1
                item['status'] = 'moved'
            except (OSError, ValueError) as error:
                reason = str(error)
                try:
                    if committed:
                        atomic_json(index_path, data)
                    if linked and source.exists() and target.exists() and os.path.samefile(source, target):
                        target.unlink()
                except OSError as rollback:
                    reason += '; rollback could not finish; original and archive bytes retained: ' + str(rollback)
                failures.append({'sourcePath': item['sourcePath'], 'reason': reason})
                item['status'] = 'failed'
                break
    return {'kind': 'asset_archive', 'mode': 'apply' if apply else 'preview',
            'referenceCheck': reference_check, 'planHash': plan_hash,
            'items': items, 'plannedMoves': planned, 'moved': moved, 'failures': failures}
