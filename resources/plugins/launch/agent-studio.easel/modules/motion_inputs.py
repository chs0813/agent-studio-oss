"""Shared workspace/source/export boundaries for the two motion renderers."""
import os
from pathlib import Path
import shutil

from content_paths import digest, inside

FIELDS = {'operation', 'projectPath', 'outputPath', 'topic', 'fps', 'quality', 'renderer', 'entryPoint', 'compositionId'}


def prepare(paths, request, renderer, entry):
    frames = request.get('operation') == 'motion.frames'
    fields = (FIELDS - {'quality', 'fps'}) | {'frames', 'cuts', 'span'} if frames else FIELDS
    if set(request) - fields or request.get('renderer', renderer) != renderer:
        raise ValueError('Unknown motion fields or renderer; runtime settings belong to the host')
    if renderer == 'hyperframes' and any(key in request for key in ['entryPoint', 'compositionId']):
        raise ValueError('Composition and entryPoint apply only to Remotion')
    fps, quality = request.get('fps', 30), request.get('quality', 'standard')
    if type(fps) is not int or not 1 <= fps <= 60 or quality not in {'draft', 'standard', 'high'}:
        raise ValueError('Use 1-60 integer fps and draft/standard/high quality')
    name, output = request.get('projectPath'), request.get('outputPath')
    if not isinstance(name, str) or Path(name).is_absolute():
        raise ValueError('Provide a workspace-relative motion project directory')
    source = paths.workspace_file(name)
    if not source.is_dir() or source == paths.workspace or source.is_relative_to(paths.workspace / 'outputs'):
        raise ValueError('Provide a source project directory outside outputs')
    if not isinstance(entry, str) or Path(entry).is_absolute():
        raise ValueError('Use an entry file relative to the source project')
    entry_file = inside(source, source / entry, existing=True)
    if not entry_file.is_file():
        raise ValueError('Motion project entry file is missing')
    if not isinstance(output, str) or Path(output).is_absolute() or Path(output).parts[:1] != ('outputs',):
        raise ValueError('Export motion artifacts under workspace outputs')
    destination = inside(inside(paths.workspace, paths.workspace / 'outputs'), paths.workspace / output)
    suffix = '.json' if frames else '.mp4'
    if destination.suffix.lower() != suffix or destination.exists() or destination.is_symlink() or destination.is_relative_to(source):
        raise ValueError('Use a new outputs ' + suffix + ' outside the source project')
    files = []
    for root, directories, names in os.walk(source, followlinks=False):
        if renderer == 'remotion':
            # Dependencies are supplied by the pinned host runtime, never copied/installed in a job.
            directories[:] = [name for name in directories if name not in {'node_modules', '.git'}]
        for name in [*directories, *names]:
            file = Path(root) / name
            if file.is_symlink():
                raise ValueError('Source project aliases must be replaced with self-contained files')
            inside(source, file, existing=True)
            if file.is_file():
                files.append(file)
            elif not file.is_dir():
                raise ValueError('Source project contains a non-regular file')
    if entry_file not in files:
        raise ValueError('Entry file must be part of the project source')
    hashes = {str(file.relative_to(paths.workspace)): digest(file) for file in files}
    return source, destination, files, hashes, fps, quality


def copy_source(paths, source, files, hashes, project):
    project.mkdir()
    for file in files:
        target = project / file.relative_to(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, target)
        if digest(target) != hashes[str(file.relative_to(paths.workspace))]:
            raise ValueError('Motion source changed while copying')
