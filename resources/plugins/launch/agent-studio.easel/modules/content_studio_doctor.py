"""Selected Studio doctor prerequisites; host facts are added by the consented facade."""
import importlib.util
import sys

from content_environment import execute as media_check


def execute(paths, request):
    if request.get('operation') != 'environment.doctor' or set(request) - {'operation', 'media'}:
        raise ValueError('Unknown Studio doctor field')
    python_ok = sys.version_info >= (3, 10)
    venv_ok = importlib.util.find_spec('venv') is not None
    checks = [
        {'id': 'media.python', 'status': 'passed' if python_ok else 'failed',
         'detail': f'Selected media Python {sys.version.split()[0]}; minimum 3.10.'},
        {'id': 'media.python-venv', 'status': 'passed' if venv_ok else 'failed',
         'detail': 'Selected Python venv module is available.' if venv_ok else 'Selected Python venv module is missing.'}]
    value = {'kind': 'environment_doctor', 'scope': 'selected_studio_dependencies',
             'checks': checks, 'agentStates': [], 'taskExecutionVerified': False}
    if 'media' in request:
        if not isinstance(request['media'], dict):
            raise ValueError('Doctor media check must be an object')
        value['media'] = media_check(paths, request['media'])
    failed = any(row['status'] == 'failed' for row in checks + value.get('media', {}).get('checks', []))
    value['status'] = 'failed' if failed else 'passed'
    return value
