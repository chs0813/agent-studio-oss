"""Static local-import closure for vendored runtime scripts; never imports upstream code."""
import ast
import posixpath
import sys
from collections import deque
from pathlib import PurePosixPath

# This source is cited by content_bridge; content_studio_doctor runs Studio's own checks.
REFERENCE_ONLY = {'easel/commands/doctor.py'}
PACKAGE_IMPORTS = {'beautifulsoup4': 'bs4', 'opencv-python': 'cv2', 'pillow': 'PIL',
                   'pymupdf': 'fitz', 'pyyaml': 'yaml'}


def external_modules(requirements: str) -> set:
    import re
    names = set(sys.stdlib_module_names)
    for line in requirements.splitlines():
        name = re.split(r'[<>=!~ \[;]', line.strip(), maxsplit=1)[0]
        if name and not name.startswith('#'):
            names.add(PACKAGE_IMPORTS.get(name.lower(), name.replace('-', '_')))
    return names


def path_value(node, names, source):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.Name):
        return '/' + source if node.id == '__file__' else names.get(node.id)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
        left, right = path_value(node.left, names, source), path_value(node.right, names, source)
        return posixpath.join(left, right) if left is not None and right is not None else None
    if isinstance(node, ast.Attribute) and node.attr == 'parent':
        value = path_value(node.value, names, source)
        return posixpath.dirname(value) if value else None
    if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Attribute) and node.value.attr == 'parents':
        value = path_value(node.value.value, names, source)
        if value and isinstance(node.slice, ast.Constant) and isinstance(node.slice.value, int):
            parents = PurePosixPath(value).parents
            return str(parents[node.slice.value]) if 0 <= node.slice.value < len(parents) else None
    if isinstance(node, ast.Call):
        if isinstance(node.func, ast.Name) and node.func.id in {'str', 'Path'} and len(node.args) == 1:
            return path_value(node.args[0], names, source)
        if isinstance(node.func, ast.Attribute) and node.func.attr in {'resolve', 'absolute'}:
            return path_value(node.func.value, names, source)
        if isinstance(node.func, ast.Attribute) and node.func.attr in {'dirname', 'abspath'} and node.args:
            value = path_value(node.args[0], names, source)
            return posixpath.dirname(value) if value and node.func.attr == 'dirname' else value
        if isinstance(node.func, ast.Attribute) and node.func.attr == 'join':
            values = [path_value(arg, names, source) for arg in node.args]
            return posixpath.join(*values) if values and all(value is not None for value in values) else None
    return None


def import_roots(module, source: str) -> list:
    names = {}
    for node in module.body:
        if isinstance(node, ast.Assign):
            value = path_value(node.value, names, source)
            if value is not None:
                for target in node.targets:
                    if isinstance(target, ast.Name):
                        names[target.id] = value
    roots = [posixpath.dirname(source), 'skills/shared/scripts', '']
    for node in ast.walk(module):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        owner = node.func.value
        if not (isinstance(owner, ast.Attribute) and owner.attr == 'path' and
                isinstance(owner.value, ast.Name) and owner.value.id == 'sys'):
            continue
        index = 1 if node.func.attr == 'insert' else 0
        if node.func.attr not in {'insert', 'append'} or len(node.args) <= index:
            continue
        value = path_value(node.args[index], names, source)
        if value is not None:
            roots.insert(0, posixpath.normpath(value).lstrip('/'))
    return list(dict.fromkeys(roots))


def imports(module):
    for node in ast.walk(module):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield alias.name, 0, []
        elif isinstance(node, ast.ImportFrom):
            yield node.module or '', node.level, [alias.name for alias in node.names if alias.name != '*']
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == 'import_module' and node.args:
            if isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
                yield node.args[0].value, 0, []


def destination(source: str, files: dict) -> str | None:
    if source.startswith('skills/shared/'):
        return source.removeprefix('skills/')
    choices = []
    for rel, upstream in files.items():
        parent, target = posixpath.dirname(upstream), posixpath.dirname(rel)
        while parent:
            if source.startswith(parent + '/'):
                choices.append((len(parent), posixpath.join(target, source[len(parent) + 1:])))
            parent, target = posixpath.dirname(parent), posixpath.dirname(target)
    if choices:
        length = max(item[0] for item in choices)
        paths = {path for size, path in choices if size == length}
        if len(paths) == 1:
            return paths.pop()
    return None


def resolve_import_closure(read, upstream: set, files: dict, seeds: set,
                           external: set, local_changes: dict, studio_owned: list) -> dict:
    known = {source: rel for rel, source in {**files, **local_changes}.items()}
    supplied = {PurePosixPath(path).stem for path in studio_owned if '/' not in path and path.endswith('.py')}
    queue = deque((rel, files[rel], False) for rel in sorted(seeds) if rel.endswith('.py') and rel in files)
    seen, added, unresolved, references = set(), {}, [], []

    def enqueue(source, importer):
        if source in known:
            queue.append((known[source], source, True))
            return
        if not source.startswith('skills/'):
            unresolved.append({'file': importer, 'module': source, 'reason': 'outside-bundled-runtime'})
            return
        rel = destination(source, files)
        if not rel or (rel in files and files[rel] != source):
            unresolved.append({'file': importer, 'module': source, 'reason': 'ambiguous-vendor-path'})
            return
        known[source] = rel
        files[rel] = source
        added[rel] = source
        queue.append((rel, source, True))

    def find(base):
        return next((path for path in [base + '.py', base + '/__init__.py'] if path in upstream), None)

    while queue:
        rel, source, required = queue.popleft()
        if source in seen:
            continue
        if rel in REFERENCE_ONLY and not required:
            references.append(rel)
            continue
        seen.add(source)
        try:
            module = ast.parse(read(source))
        except SyntaxError:
            unresolved.append({'file': rel, 'module': source, 'reason': 'unsupported-python-syntax'})
            continue
        roots = import_roots(module, source)
        for name, level, aliases in imports(module):
            root_name = name.split('.')[0]
            if not level and (root_name in external or root_name in supplied):
                continue
            search = roots
            if level:
                parent = posixpath.dirname(source)
                for _ in range(level - 1):
                    parent = posixpath.dirname(parent)
                search = [parent]
            base = name.replace('.', '/')
            found = next((candidate for root in search if (candidate := find(posixpath.join(root, base)))), None) if name else None
            children = []
            for alias in aliases:
                child = next((candidate for root in search if (candidate := find(posixpath.join(root, base, alias)))), None)
                if child:
                    children.append(child)
            if not found and not children:
                unresolved.append({'file': rel, 'module': '.' * level + (name or ','.join(aliases)), 'reason': 'module-not-found'})
                continue
            for dependency in ([found] if found else []) + children:
                enqueue(dependency, rel)
                parent = posixpath.dirname(dependency)
                while parent and parent not in search:
                    init = parent + '/__init__.py'
                    if init != dependency and init in upstream:
                        enqueue(init, rel)
                    parent = posixpath.dirname(parent)
    return {'addedShared': [{'file': rel, 'upstream': path} for rel, path in sorted(added.items())],
            'unresolvedImports': [{'file': file, 'module': module, 'reason': reason} for file, module, reason in sorted({(item['file'], item['module'], item['reason']) for item in unresolved})],
            'referenceOnly': sorted(references)}
