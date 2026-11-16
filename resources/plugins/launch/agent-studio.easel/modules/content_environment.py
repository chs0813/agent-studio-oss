"""Read selected media prerequisites without starting agents, rendering or loading models."""
import re
import subprocess
import sys

from asr_runtime import model_reference
from media_backends import DEFAULTS, backend, selection
from video_runtime import tools

CAPABILITIES = {'audio.run', 'audio.mix', 'video.run', 'shortvideo.run', 'asr.run', 'motion.render'}


def execute(paths, request):
    capabilities = request.get('capabilities')
    if (request.get('operation') != 'environment.check' or not isinstance(capabilities, list)
            or not 1 <= len(capabilities) <= len(CAPABILITIES)
            or any(not isinstance(value, str) or value not in CAPABILITIES for value in capabilities)
            or len(set(capabilities)) != len(capabilities)):
        raise ValueError('Choose distinct supported media capabilities')
    renderer = request.get('renderer')
    if renderer is not None and (not isinstance(renderer, str) or renderer not in {'hyperframes', 'remotion'}):
        raise ValueError('Choose HyperFrames or Remotion')
    model = request.get('model', 'base')
    if not isinstance(model, str) or len(model) > 160 or not re.fullmatch(r'[a-z][a-z0-9.-]*', model):
        raise ValueError('Choose an original ASR model name')
    _, bindings = selection(paths)
    selected = []
    for capability in capabilities:
        identifier = bindings.get(capability, DEFAULTS[capability])
        if capability == 'motion.render' and renderer:
            identifier = {'hyperframes': 'hyperframes-motion', 'remotion': 'remotion-motion'}[renderer]
        backend(capability, identifier)
        selected.append((capability, identifier))
    rows = []
    def add(capability, identifier, name, status, detail, runtime_tools=None):
        value = {'capability': capability, 'backend': identifier, 'name': name,
                 'status': status, 'detail': detail[:600]}
        if runtime_tools is not None:
            value['tools'] = runtime_tools
        rows.append(value)
    for capability, identifier in selected:
        try:
            if capability == 'motion.render':
                if identifier == 'remotion-motion':
                    from content_remotion import runtime
                    _, runtime_tools = runtime()
                else:
                    from content_motion import runtime
                    _, _, runtime_tools, _ = runtime()
                add(capability, identifier, 'motion.runtime', 'passed',
                    'Installed renderer prerequisites; no render was performed', runtime_tools)
            else:
                namespace = 'AUDIO' if capability.startswith('audio.') else 'VIDEO'
                for name, spec in tools(namespace).items():
                    result = subprocess.run([spec['path'], '-version'], capture_output=True,
                                            text=True, encoding='utf-8', errors='replace', timeout=5)
                    first_line = result.stdout.strip().split('\n')[0]
                    ready = result.returncode == 0 and first_line.startswith(name + ' version ')
                    add(capability, identifier, name, 'passed' if ready else 'failed',
                        first_line if ready else 'Selected binary did not return a valid version', {name: spec})
        except (OSError, ValueError, ImportError, subprocess.TimeoutExpired) as error:
            add(capability, identifier, 'runtime', 'failed', str(error))
        if capability == 'asr.run':
            try:
                model_reference(model)
                add(capability, identifier, 'asr.model', 'passed',
                    model + ': local files and package metadata found; no inference was performed')
            except (OSError, ValueError, ImportError) as error:
                add(capability, identifier, 'asr.model', 'failed', model + ': ' + str(error))
    return {'kind': 'environment_check', 'scope': 'selected_media_dependencies',
            'pythonExecutable': sys.executable, 'checks': rows}
