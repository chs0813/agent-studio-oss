"""Append, export and compare through the original ordered profile owner."""
import difflib
from datetime import datetime, timezone

from content_paths import atomic_text, component, digest, inside, publish_text
from vendor import persona


def execute(paths, request, profile_files):
    name = request['name']
    profile_files(paths, name)
    operation = request['operation']
    if operation == 'profiles.memoryUpdate':
        discovery = request.get('discovery')
        recommendation = request.get('recommendation')
        source = request.get('dataSource', '用户口述')
        if (not isinstance(discovery, str) or not discovery.strip() or len(discovery) > 16000
                or not isinstance(recommendation, str) or not recommendation.strip()
                or len(recommendation) > 16000 or source not in ('用户口述', '数据报告', '帖子反馈')):
            raise ValueError('Provide a valid finding, recommendation and original data source')
        path = paths.profile_file(name, 'memory.md')
        original = path.read_text(encoding='utf-8') if path.exists() else ''
        body = '- 发现：' + discovery.strip() + '\n- 行动建议：' + recommendation.strip()
        appended = body not in original
        content = original
        entry = None
        if appended:
            date = datetime.now(timezone.utc).strftime('%Y-%m-%d')
            content = original + ('\n' if original and not original.endswith('\n') else '')
            entry = '### ' + date + ' — ' + source + '\n' + body + '\n'
            content += '\n' + entry
            atomic_text(path, content)
        return {'kind': 'profile_memory', 'name': name, 'filename': 'memory.md',
                'appended': appended, 'entry': entry,
                'byteLength': path.stat().st_size, 'sha256': 'sha256:' + digest(path)}
    if operation == 'profiles.export':
        date = datetime.now(timezone.utc).strftime('%Y-%m-%d')
        root = inside(paths.workspace, paths.workspace / 'outputs')
        relative = request.get('outputPath', 'outputs/' + name + '-' + date + '/profile-export.md')
        if not isinstance(relative, str) or not relative.strip():
            raise ValueError('Profile export output path is required')
        output = inside(root, paths.workspace / relative)
        if output.suffix.lower() != '.md':
            raise ValueError('Profile export must be Markdown')
        publish_text(output, '# 画像导出：' + name + '\n\n' + persona.load_profile_text(name) + '\n')
        return {'kind': 'profile_export', 'name': name, 'output': {
            'path': output.relative_to(paths.workspace).as_posix(),
            'byteLength': output.stat().st_size, 'sha256': 'sha256:' + digest(output)}}
    if operation == 'profiles.diff':
        other = component(request['otherName'])
        profile_files(paths, other)
        fields = []
        for dimension in ['identity', 'style', 'audience', 'platforms', 'preferences']:
            filename = dimension + '.md'
            left, right = (paths.profile_file(n, filename) for n in [name, other])
            before = left.read_text(encoding='utf-8') if left.exists() else ''
            after = right.read_text(encoding='utf-8') if right.exists() else ''
            fields.append({'filename': filename, 'identical': left.exists() == right.exists() and before == after,
                           'beforeSha256': 'sha256:' + digest(left) if left.exists() else None,
                           'afterSha256': 'sha256:' + digest(right) if right.exists() else None,
                           'diff': ''.join(difflib.unified_diff(
                               before.splitlines(keepends=True), after.splitlines(keepends=True),
                               fromfile=name + '/' + filename, tofile=other + '/' + filename))})
        return {'kind': 'profile_diff', 'name': name, 'otherName': other, 'fields': fields}
    raise ValueError('Unknown profile management operation')
