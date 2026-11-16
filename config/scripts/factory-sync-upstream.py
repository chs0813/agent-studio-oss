#!/usr/bin/env python3
"""Sync the bundled Easel capability sources with an upstream Easel git checkout.

Upstream files stay byte-identical in modules/vendor; Studio behaviour lives in the
adapters around them. modules/vendor/UPSTREAM.json records the upstream commit and the
upstream path of every vendored file, so a sync is: follow upstream renames, refresh
changed files, add new skills, and recompute the hashes the runtime verifies.

  factory-sync-upstream.py --source /tmp/easel-upstream-clone --init --base <commit>
  factory-sync-upstream.py --source /tmp/easel-upstream-clone --ref origin/main          # report
  factory-sync-upstream.py --source /tmp/easel-upstream-clone --ref origin/main --write  # apply
  factory-sync-upstream.py --refresh-manifests                                  # rehash only

--write also rebuilds the workshop panel, which formats derived JSON and refreshes the
bundled plugin hash. Hand-adapted derived files are reported until marked --reviewed.
"""
import argparse
import ast
import hashlib
import json
import posixpath
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from factory_derived import GENERATORS
from factory_imports import resolve_import_closure, external_modules  # noqa: E402

PLUGIN = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel'
VENDOR = PLUGIN / 'modules/vendor'
STATE = VENDOR / 'UPSTREAM.json'
PROVENANCE = PLUGIN / 'source-provenance.json'
CATALOGUE = VENDOR / 'skills/catalogue.json'
TASK_RESOURCES = VENDOR / 'skills/task-resources.json'
# Files Studio derives from upstream sources rather than copying them byte for byte.
DERIVED = {'UPSTREAM.json', 'skills/catalogue.json', 'skills/task-resources.json'}
SKILL_ROOTS = ('skills/builtin', 'skills/openclaw')
DISPLAY_NAMES = 'web/frontend/src/lib/skillDisplayNames.ts'


def git(source: Path, *args: str, binary: bool = False):
    result = subprocess.run(['git', '-C', str(source), *args], capture_output=True, check=True)
    return result.stdout if binary else result.stdout.decode('utf-8')


def blob_sha(data: bytes) -> str:
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tree(source: Path, commit: str) -> dict:
    files = {}
    for line in git(source, 'ls-tree', '-r', commit).splitlines():
        meta, path = line.split('\t', 1)
        files[path] = meta.split()[2]
    return files


def vendored_files() -> list:
    return sorted(p.relative_to(VENDOR).as_posix() for p in VENDOR.rglob('*')
                  if p.is_file() and '__pycache__' not in p.parts)


def suffix_score(vendored: str, upstream: str) -> int:
    a, b = vendored.split('/')[::-1], upstream.split('/')[::-1]
    score = 0
    while score < min(len(a), len(b)) and a[score] == b[score]:
        score += 1
    return score


def init_state(source: Path, base: str) -> dict:
    """Map each vendored file to its upstream path at `base` by identical bytes."""
    upstream = tree(source, base)
    by_blob = {}
    for path, blob in upstream.items():
        by_blob.setdefault(blob, []).append(path)
    by_name = {}
    for path in upstream:
        by_name.setdefault(posixpath.basename(path), []).append(path)
    files, local, unmapped = {}, {}, []
    for rel in vendored_files():
        if rel in DERIVED:
            continue
        data = (VENDOR / rel).read_bytes()
        candidates = by_blob.get(blob_sha(data))
        if candidates:
            files[rel] = max(candidates, key=lambda path: suffix_score(rel, path))
            continue
        named = [path for path in by_name.get(posixpath.basename(rel), [])
                 if suffix_score(rel, path) >= 1]
        if named:
            local[rel] = max(named, key=lambda path: suffix_score(rel, path))
        else:
            unmapped.append(rel)
    return {'repository': 'ZJU-REAL/Easel', 'commit': git(source, 'rev-parse', base).strip(),
            'files': files, 'localChanges': local, 'studioOwned': unmapped}


def renames(source: Path, base: str, target: str) -> tuple:
    moved, deleted = {}, set()
    for line in git(source, 'diff', '--name-status', '-M50', base, target).splitlines():
        parts = line.split('\t')
        if parts[0].startswith('R'):
            moved[parts[1]] = parts[2]
        elif parts[0] == 'D':
            deleted.add(parts[1])
    return moved, deleted


def directory_moves(moved: dict) -> list:
    """Directory prefixes renamed upstream, inferred from file renames (longest first)."""
    prefixes = {}
    for old, new in moved.items():
        a, b = old.split('/'), new.split('/')
        while a and b and a[-1] == b[-1]:
            a, b = a[:-1], b[:-1]
        if a and b:
            prefixes['/'.join(a) + '/'] = '/'.join(b) + '/'
    return sorted(prefixes.items(), key=lambda item: -len(item[0]))


def follow(path: str, moved: dict, prefixes: list, upstream: dict) -> str:
    """A file edited heavily enough to defeat rename detection still follows its directory."""
    if path in moved:
        return moved[path]
    for old, new in prefixes:
        if path.startswith(old) and new + path[len(old):] in upstream:
            return new + path[len(old):]
    return path


def parse_display_names(text: str) -> dict:
    """Read the upstream skill display-name object literal without executing it."""
    start = text.index('= {') + 2
    names = ast.literal_eval(text[start:text.index('\n};', start) + 2])
    if not isinstance(names, dict) or any(
            not isinstance(key, str) or not isinstance(value, str) or not value.strip()
            for key, value in names.items()):
        raise ValueError('Original skill display names must be a string dictionary')
    return names


def same_content(rel: str, current: str, generated: str) -> bool:
    """JSON is reformatted by the commit hooks, so compare parsed values rather than bytes."""
    if rel.endswith('.json'):
        return json.loads(current) == json.loads(generated)
    return current == generated


def extract_module(text: str, spec: dict) -> str:
    """Rebuild a Studio module from named upstream top-level definitions and their dependencies."""
    tree = ast.parse(text)
    defs = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            defs[node.name] = node
        elif isinstance(node, ast.Assign):
            defs.update((t.id, node) for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            defs[node.target.id] = node
    exclude = set(spec.get('exclude', []))
    wanted, pending = set(), list(spec['names'])
    while pending:
        name = pending.pop()
        if name in wanted or name in exclude or name not in defs:
            continue
        wanted.add(name)
        pending.extend(sub.id for sub in ast.walk(defs[name]) if isinstance(sub, ast.Name))
    missing = [name for name in spec['names'] if name not in wanted]
    if missing:
        raise ValueError(f'Upstream no longer defines {missing}')
    nodes = sorted({id(defs[name]): defs[name] for name in wanted}.values(), key=lambda n: n.lineno)
    chains = set()
    for node in nodes:
        for sub in ast.walk(node):
            parts = []
            while isinstance(sub, ast.Attribute):
                parts.insert(0, sub.attr)
                sub = sub.value
            if isinstance(sub, ast.Name):
                chains.update('.'.join([sub.id, *parts[:i]]) for i in range(len(parts) + 1))
    imports = list(spec.get('imports', []))
    for node in tree.body:
        if isinstance(node, ast.Import) and any(alias.asname in chains or alias.name in chains
                                                for alias in node.names):
            imports.append(ast.get_source_segment(text, node))
        elif isinstance(node, ast.ImportFrom) and any((alias.asname or alias.name) in chains
                                                      for alias in node.names):
            imports.append(ast.get_source_segment(text, node))
    out = f'"""{spec["doc"]}"""\n' + ''.join(line + '\n' for line in imports)
    blocks = ([spec['preamble']] if spec.get('preamble') else []) + \
        [(node, ast.get_source_segment(text, node)) for node in nodes]
    for block in blocks:
        source = block[1] if isinstance(block, tuple) else block
        is_def = isinstance(block, tuple) and isinstance(
            block[0], (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
        out += ('\n\n' if is_def else '\n') + source.rstrip('\n') + '\n'
    return out


def skill_documents(upstream: dict) -> dict:
    for root in SKILL_ROOTS:
        found = {path.split('/')[2]: path for path in upstream
                 if path.startswith(root + '/') and path.endswith('/SKILL.md')
                 and path.count('/') == 3}
        if found:
            return found
    return {}


def sync(source: Path, ref: str, write: bool, start: str | None = None,
         reviewed: tuple = ()) -> dict:
    if write:
        preview = sync(source, ref, False, start, reviewed)
        pending = [item['file'] for item in preview['derivedSourcesChanged'] if item['file'] not in reviewed]
        if preview['conflicts'] or preview['removed'] or preview['unresolvedImports'] or pending:
            raise ValueError('Sync preflight blocked before writes: ' + json.dumps({
                'conflicts': preview['conflicts'], 'removed': preview['removed'],
                'unresolvedImports': preview['unresolvedImports'], 'unreviewedDerived': pending}, ensure_ascii=False))
    state = json.loads(STATE.read_text(encoding='utf-8'))
    base = git(source, 'rev-parse', start).strip() if start else state['commit']
    target = git(source, 'rev-parse', ref).strip()
    moved, deleted = renames(source, base, target)
    upstream = tree(source, target)
    prefixes = directory_moves(moved)
    git(source, 'merge-base', '--is-ancestor', base, target)
    report = {'from': base, 'to': target,
              'behind': int(git(source, 'rev-list', '--count', f'{base}..{target}')),
              'committedAt': git(source, 'show', '-s', '--format=%cI', base).strip(),
              'changed': [], 'renamed': [], 'removed': [],
              'conflicts': [], 'addedSkills': [], 'addedSkillFiles': [], 'derivedSourcesChanged': []}
    files = {}
    for rel, path in sorted(state['files'].items()):
        current = follow(path, moved, prefixes, upstream)
        if current != path:
            report['renamed'].append({'file': rel, 'from': path, 'to': current})
        if current not in upstream:
            report['removed'].append({'file': rel, 'upstream': path})
            files[rel] = path
            continue
        files[rel] = current
        data = git(source, 'show', f'{target}:{current}', binary=True)
        if (VENDOR / rel).read_bytes() != data:
            report['changed'].append(rel)
            if write:
                (VENDOR / rel).write_bytes(data)
    local = {}
    for rel, path in sorted(state.get('localChanges', {}).items()):
        current = follow(path, moved, prefixes, upstream)
        local[rel] = current
        if current in upstream and git(source, 'show', f'{base}:{path}', binary=True) != \
                git(source, 'show', f'{target}:{current}', binary=True):
            report['conflicts'].append({'file': rel, 'upstream': current})
    extracted = state.get('extracted', {})
    report['extractedUpdated'] = []
    for rel, spec in sorted(extracted.items()):
        spec['source'] = follow(spec['source'], moved, prefixes, upstream)
        text = extract_module(git(source, 'show', f"{target}:{spec['source']}"), spec)
        if (VENDOR / rel).read_text(encoding='utf-8') != text:
            report['extractedUpdated'].append(rel)
            if write:
                (VENDOR / rel).write_text(text, encoding='utf-8')
    def read(path: str) -> str:
        return git(source, 'show', f'{target}:{follow(path, moved, prefixes, upstream)}')

    for rel, generate in sorted(GENERATORS.items()):
        text = generate(read)
        current = (VENDOR / rel).read_text(encoding='utf-8') if (VENDOR / rel).exists() else ''
        if not current or not same_content(rel, current, text):
            report['extractedUpdated'].append(rel)
            if write:
                (VENDOR / rel).write_text(text, encoding='utf-8')
    catalogue = json.loads(CATALOGUE.read_text(encoding='utf-8'))
    known = {entry['name'] for entry in catalogue}
    for name, path in sorted(skill_documents(upstream).items()):
        if name in known:
            continue
        report['addedSkills'].append(name)
        root = posixpath.dirname(path) + '/'
        resources = json.loads(TASK_RESOURCES.read_text(encoding='utf-8'))
        resources[name] = []
        for item in sorted(upstream):
            if not item.startswith(root):
                continue
            suffix = item[len(root):]
            rel = f'skills/{name}/{suffix}'
            files[rel] = item
            report['addedSkillFiles'].append(rel)
            data = git(source, 'show', f'{target}:{item}', binary=True)
            if suffix.startswith(('scripts/', 'references/', 'assets/', 'templates/')):
                resources[name].append({'filename': suffix, 'sha256': sha256(data)})
            if write:
                target_file = VENDOR / rel
                target_file.parent.mkdir(parents=True, exist_ok=True)
                target_file.write_bytes(data)
        if write:
            TASK_RESOURCES.write_text(json.dumps(resources, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            catalogue.append({'name': name, 'source_file': path, 'sha256': '', 'displayName': name})
    seeds = set(report['changed']) | set(report['addedSkillFiles'])
    closure = resolve_import_closure(read, set(upstream), files, seeds,
                                     external_modules(GENERATORS['requirements.txt'](read)),
                                     local, state.get('studioOwned', []))
    report.update(closure)
    if write:
        for entry in closure['addedShared']:
            target_file = VENDOR / entry['file']
            target_file.parent.mkdir(parents=True, exist_ok=True)
            target_file.write_bytes(git(source, 'show', f"{target}:{entry['upstream']}", binary=True))
    if DISPLAY_NAMES in upstream:
        names = parse_display_names(git(source, 'show', f'{target}:{DISPLAY_NAMES}'))
        for entry in catalogue:
            entry['displayName'] = names.get(entry['name'], entry['displayName'])
    # Hand-adapted files: report sources that changed since the last human review.
    derived = state.get('derived', {})
    for rel, entry in sorted(derived.items()):
        reviewed_moves, _ = renames(source, entry['reviewed'], target)
        reviewed_prefixes = directory_moves(reviewed_moves)
        changed = []
        for path in entry['sources']:
            current = follow(path, reviewed_moves, reviewed_prefixes, upstream)
            if current not in upstream or git(source, 'show', f"{entry['reviewed']}:{path}",
                                              binary=True) != \
                    git(source, 'show', f'{target}:{current}', binary=True):
                changed.append(current)
        if changed:
            report['derivedSourcesChanged'].append({'file': rel, 'sources': changed})
        if write and rel in reviewed:
            entry.update(reviewed=target, sources=[
                follow(path, reviewed_moves, reviewed_prefixes, upstream) for path in entry['sources']])
    if write:
        refresh_manifests(catalogue, files)
        state.update(commit=target, committedAt=git(source, 'show', '-s', '--format=%cI', target).strip(),
                     files=files, localChanges=local, extracted=extracted,
                     derived=derived)
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return report


def refresh_manifests(catalogue: list, files: dict) -> None:
    """Recompute the hashes the runtime verifies so they match the refreshed bytes."""
    for entry in catalogue:
        document = VENDOR / 'skills' / entry['name'] / 'SKILL.md'
        entry['sha256'] = sha256(document.read_bytes())
        entry['source_file'] = files.get(f"skills/{entry['name']}/SKILL.md", entry['source_file'])
    CATALOGUE.write_text(json.dumps(catalogue, ensure_ascii=False, indent=2) + '\n',
                         encoding='utf-8')
    # Resolve resource names exactly as the runtime does.
    sys.path.insert(0, str(PLUGIN / 'modules'))
    from skill_resource_prompt import resource_path
    resources = json.loads(TASK_RESOURCES.read_text(encoding='utf-8'))
    for skill, entries in resources.items():
        for entry in entries:
            path = resource_path(VENDOR / 'skills', skill, entry['filename'])
            entry['sha256'] = sha256(path.read_bytes())
    TASK_RESOURCES.write_text(json.dumps(resources, ensure_ascii=False, indent=2) + '\n',
                              encoding='utf-8')


def main() -> int:
    global PLUGIN, VENDOR, STATE, PROVENANCE, CATALOGUE, TASK_RESOURCES
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--source', type=Path, help='upstream Easel git checkout')
    parser.add_argument('--ref', default='origin/main')
    parser.add_argument('--bundle-root', type=Path, help='installed bundle (read-only report only)')
    parser.add_argument('--write', action='store_true', help='apply instead of reporting')
    parser.add_argument('--from', dest='start', help='compare from this commit instead of the recorded one')
    parser.add_argument('--reviewed', action='append', default=[],
                        help='mark a derived file reviewed against --ref (with --write)')
    parser.add_argument('--init', action='store_true', help='create UPSTREAM.json from --base')
    parser.add_argument('--base', help='upstream commit the current vendor files came from')
    parser.add_argument('--refresh-manifests', action='store_true',
                        help='recompute catalogue and task-resource hashes from vendored bytes')
    args = parser.parse_args()
    if args.bundle_root:
        if args.write or args.init or args.refresh_manifests:
            parser.error('--bundle-root is restricted to read-only reports')
        PLUGIN = args.bundle_root.resolve(strict=True)
        VENDOR = PLUGIN / 'modules/vendor'
        STATE = VENDOR / 'UPSTREAM.json'
        PROVENANCE = PLUGIN / 'source-provenance.json'
        CATALOGUE = VENDOR / 'skills/catalogue.json'
        TASK_RESOURCES = VENDOR / 'skills/task-resources.json'
    if args.refresh_manifests:
        state = json.loads(STATE.read_text(encoding='utf-8'))
        refresh_manifests(json.loads(CATALOGUE.read_text(encoding='utf-8')), state['files'])
        return 0
    if not args.source:
        parser.error('--source is required')
    source = args.source.expanduser().resolve(strict=True)
    if args.init:
        if not args.base:
            parser.error('--init requires --base')
        state = init_state(source, args.base)
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(json.dumps({'mapped': len(state['files']), 'localChanges': state['localChanges'],
                          'studioOwned': state['studioOwned']}, ensure_ascii=False, indent=2))
        return 0
    report = sync(source, args.ref, args.write, args.start, tuple(args.reviewed))
    if args.write:
        # Formats the derived JSON and refreshes the bundled plugin hash.
        subprocess.run(['node', str(Path(__file__).with_name('build-easel-workshop-panel.mjs'))],
                       check=True)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if report['conflicts'] or report['unresolvedImports'] else 0


if __name__ == '__main__':
    sys.exit(main())
