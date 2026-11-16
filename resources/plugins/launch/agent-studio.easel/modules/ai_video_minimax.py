"""Replaceable MiniMax protocol adapter; execution and persistence stay with the host."""
import os
import sys
import time
from urllib.parse import urlparse, urlencode


def configuration(request):
    base = os.environ.get('MINIMAX_VIDEO_BASE_URL') or os.environ.get('MINIMAX_BASE_URL') or 'https://api.minimax.io'
    return {'id': 'minimax', 'model': request.get('model') or
            os.environ.get('MINIMAX_VIDEO_MODEL') or 'MiniMax-Hailuo-2.3',
            'configured': bool(os.environ.get('MINIMAX_API_KEY', '').strip()),
            'host': urlparse(base).hostname or '',
            'missing': [] if os.environ.get('MINIMAX_API_KEY', '').strip() else ['MINIMAX_API_KEY'],
            'nativeAudioDeclared': False, 'dialogueFaithfulDeclared': False}


def generate(original, arguments, image):
    # Official Hailuo 2.3 / 02 API supports 6 or 10 seconds at 768P, not 4–5.
    models = ('MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-02')
    if arguments.model not in models or arguments.duration not in (6, 10):
        raise ValueError('MiniMax Hailuo 2.3 / 02 requires a confirmed duration of 6 or 10 seconds')
    if arguments.audio == 'on':
        raise ValueError('MiniMax Hailuo adapter does not declare native audio; use existing postproduction audio')
    if not image and arguments.ratio != '16:9':
        raise ValueError('MiniMax text-to-video has no aspect-ratio field; use 16:9 or a matching image input')
    base = (os.environ.get('MINIMAX_VIDEO_BASE_URL') or os.environ.get('MINIMAX_BASE_URL') or
            'https://api.minimax.io').rstrip('/').removesuffix('/v1')
    headers = {'Authorization': 'Bearer ' + original['require_env']('MINIMAX_API_KEY')}

    def call(path, **fields):
        response = original['http_request'](base + path, headers, **fields)
        if response.get('base_resp', {}).get('status_code') != 0:
            raise ValueError('MiniMax API rejected request: ' + str(response.get('base_resp', {})))
        return response

    payload = {'model': arguments.model, 'prompt': arguments.prompt,
               'duration': arguments.duration, 'resolution': '768P'}
    if image:
        payload['first_frame_image'] = original['_image_to_data_or_url'](image)
    submitted = call('/v1/video_generation', method='POST', payload=payload)
    task_id = submitted.get('task_id')
    if not task_id:
        raise ValueError('MiniMax did not return a task ID')
    print('MiniMax task_id=' + str(task_id), file=sys.stderr)
    started = time.monotonic()
    while time.monotonic() - started <= arguments.timeout:
        result = call('/v1/query/video_generation?' + urlencode({'task_id': task_id}))
        if result.get('status') == 'Success':
            file_id = result.get('file_id')
            if not file_id:
                raise ValueError('MiniMax succeeded without a video file ID')
            file = call('/v1/files/retrieve?' + urlencode({'file_id': file_id}))
            url = file.get('file', {}).get('download_url')
            if not url or urlparse(url).scheme not in ('http', 'https'):
                raise ValueError('MiniMax did not return a video download URL')
            return original['download_video'](url, arguments.output)
        if result.get('status') not in ('Preparing', 'Queueing', 'Processing'):
            raise ValueError('MiniMax task failed: task_id=' + str(task_id) + ' status=' + str(result.get('status')))
        time.sleep(arguments.poll_interval)
    raise ValueError('MiniMax task timed out; query task_id=' + str(task_id) + ' before resubmitting')
