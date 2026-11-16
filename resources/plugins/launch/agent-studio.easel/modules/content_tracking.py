"""Original Easel tracking calculations bound to workspace-owned snapshot paths."""
import contextlib
from datetime import date
import io
import json
from pathlib import Path
import runpy
import tempfile

from content_export_files import publish
from content_paths import digest, inside
from tracking_inputs import check_counts, inspect_snapshots, validate

VENDOR = Path(__file__).with_name('vendor')
SCRIPT = 'skills/skill-data-tracker/scripts/track.py'


def execute(paths, request):
    output, follower = validate(paths, request)
    mode = request['mode']
    profile = request.get('profile', 'default') if mode != 'export-followers' else request.get('profile')
    roots = [inside(paths.workspace, paths.workspace / 'outputs' / name / 'snapshots')
             for name in ('_analytics', 'analytics')]
    input_hashes = inspect_snapshots(paths, roots, profile)
    if len(json.dumps(input_hashes).encode('utf-8')) > 512 * 1024:
        raise ValueError('Tracking input metadata exceeds the shared report budget; narrow the profile')
    original = runpy.run_path(str(VENDOR / SCRIPT))
    main = original['main']
    namespace = main.__globals__
    namespace.update(PROJECT_ROOT=paths.workspace, SNAP_ROOT=roots[0], LEGACY_SNAP_ROOT=roots[1])
    load = namespace['load_snapshots']
    platform = request.get('platform')
    if mode in {'trend', 'lifecycle'} and not platform:
        platforms = {row.get('platform') for row in load(profile)}
        if len(platforms) > 1:
            raise ValueError('Choose platform; multiple platform series cannot be combined')
    if mode == 'snapshot':
        day = request.get('date', date.today().isoformat())
        inside(paths.workspace, roots[0] / profile / platform / (day + '.json'))
        # Original snapshot delta picks the latest different date across platforms, even in the future.
        # Keep its original calculation while limiting the comparison to this platform's earlier dates.
        namespace['load_snapshots'] = lambda name: [r for r in load(name)
                                                   if r.get('platform') == platform and r.get('date', '') < day]
    posts = None
    if 'postsPath' in request:
        posts = paths.workspace_file(request['postsPath'])
        if not posts.is_file() or posts.suffix.lower() != '.json' or posts.stat().st_size > 5 * 1024 * 1024:
            raise ValueError('Use an existing workspace post snapshot JSON, at most 5 MB')
        data = json.loads(posts.read_bytes())
        if not isinstance(data, list) or not data or len(data) > 10000 or any(not isinstance(r, dict) for r in data):
            raise ValueError('Provide a bounded array of observed post snapshots')
        check_counts(data)
        if len(json.dumps(data, ensure_ascii=False, allow_nan=False).encode('utf-8')) > 1024 * 1024:
            raise ValueError('Post snapshots exceed the shared report budget; narrow the observed batch')
        input_hashes[posts.relative_to(paths.workspace).as_posix()] = digest(posts)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.tracking-', dir=output.parent) as folder:
        temporary = Path(folder)
        args = [mode]
        for name in ('profile', 'platform', 'date', 'followers', 'totalLikes', 'totalPosts',
                     'metric', 'since', 'until', 'postTitle'):
            if name in request:
                flag = {'totalLikes': 'total-likes', 'totalPosts': 'total-posts', 'postTitle': 'post-title'}.get(name, name)
                args += ['--' + flag + '=' + str(request[name])]
        if posts:
            snapshot = temporary / 'posts.json'
            snapshot.write_bytes(posts.read_bytes())
            args += ['--posts', str(snapshot)]
        exported = temporary / 'followers.json'
        if follower:
            args += ['--output', str(exported)]
        stdout, stderr = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                main(args)
        except SystemExit as error:
            raise ValueError('Original tracking refused input: ' + str(error)) from error
        analysis = json.loads(stdout.getvalue())
        snapshot_path = None
        if mode == 'snapshot':
            path = inside(paths.workspace, Path(analysis['path']), existing=True)
            snapshot_path = path.relative_to(paths.workspace).as_posix()
            analysis['path'] = snapshot_path
        if follower:
            analysis['path'] = follower.relative_to(paths.workspace).as_posix()
        report = {'kind': 'tracking_report', 'mode': mode, 'profile': profile, 'platform': platform,
                  'sourceDescription': request['sourceDescription'], 'requiresNetwork': False,
                  'snapshotPath': snapshot_path, 'inputHashes': input_hashes,
                  'sourceHashes': {SCRIPT: digest(VENDOR / SCRIPT),
                                   'shared/scripts/social_stats.py': digest(VENDOR / 'shared/scripts/social_stats.py')},
                  'analysis': analysis, 'limitations': [stderr.getvalue().strip()] if stderr.getvalue().strip() else []}
        text = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
        if len(text.encode('utf-8')) > 2 * 1024 * 1024 - 32 * 1024:
            raise ValueError('Tracking report exceeds the shared output budget')
        staged = temporary / 'report.json'
        staged.write_text(text, encoding='utf-8')
        staged_files, targets = [staged], [output]
        if follower:
            staged_files.append(exported)
            targets.append(follower)
        publish(staged_files, targets)
    report['artifacts'] = [{'path': target.relative_to(paths.workspace).as_posix(),
                            'sha256': 'sha256:' + digest(target), 'bytes': target.stat().st_size,
                            'mediaType': 'application/json'} for target in targets]
    return report
