"""Scope upstream path discovery and retain its checkpoints within the execution workspace."""
import contextlib
import os
import runpy
import sys
import tempfile
from pathlib import Path

from content_paths import inside


def load_assembler(original, workspace):
    previous_root = os.environ.get('EASEL_ROOT')
    previous_module = sys.modules.pop('output_paths', None)
    try:
        os.environ['EASEL_ROOT'] = str(workspace)
        loaded = runpy.run_path(str(original))
    finally:
        sys.modules.pop('output_paths', None)
        if previous_module is not None:
            sys.modules['output_paths'] = previous_module
        if previous_root is None:
            os.environ.pop('EASEL_ROOT', None)
        else:
            os.environ['EASEL_ROOT'] = previous_root

    def validate_output(path, *, create_parent=False):
        result = inside(workspace, Path(path))
        if create_parent:
            result.parent.mkdir(parents=True, exist_ok=True)
            inside(workspace, result.parent, existing=True)
        return result

    # Studio permits the user's confirmed workspace output, including its staging directory.
    loaded['cmd_assemble'].__globals__['validate_output_path'] = validate_output
    return loaded


def staging(workspace, output, resume):
    if not resume:
        return tempfile.TemporaryDirectory(prefix='.short-video-', dir=output.parent)
    directory = inside(workspace, output.parent / ('.' + output.name + '.studio-resume'))
    directory.mkdir(exist_ok=True)
    inside(workspace, directory, existing=True)
    return contextlib.nullcontext(directory)
