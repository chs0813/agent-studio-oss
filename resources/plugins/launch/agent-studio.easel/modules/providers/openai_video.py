"""OpenAI video envelopes through the existing Easel execution and artifact owner."""
import base64
from pathlib import Path
import urllib.request
from urllib.parse import quote, urljoin, urlparse


class NoCredentialRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        raise ValueError('Authenticated video content must not redirect credentials')


def origin(url):
    value = urlparse(url)
    return value.scheme, value.hostname, value.port or (443 if value.scheme == 'https' else 80)


def deliver(original, result, endpoint, headers, output, timeout):
    encoded = result.get('b64_video')
    if encoded is not None:
        if not isinstance(encoded, str):
            raise ValueError('Invalid inline video bytes')
        output.write_bytes(base64.b64decode(encoded, validate=True))
        return output
    reference = result.get('content_url') or original['_find_video_url'](result)
    if not isinstance(reference, str) or not reference:
        return None
    url = urljoin(endpoint + '/', reference)
    if urlparse(url).scheme not in ('http', 'https'):
        raise ValueError('Unsupported video content protocol')
    if origin(url) != origin(endpoint):
        # Existing CDN delivery remains anonymous; never send the transport credential.
        return original['download_video'](url, output, timeout=timeout)
    request = urllib.request.Request(url, headers={'User-Agent': original['UA'], **headers})
    handlers = [NoCredentialRedirect()]
    if urlparse(url).hostname in ('localhost', '127.0.0.1', '::1'):
        handlers.insert(0, urllib.request.ProxyHandler({}))
    with urllib.request.build_opener(*handlers).open(request, timeout=timeout) as response:
        output.write_bytes(response.read())
    return output


def generate(original, arguments, image):
    base = original['require_env']('VIDEO_BASE_URL').rstrip('/')
    endpoint = base + '/videos'
    headers = {'Authorization': 'Bearer ' + original['require_env']('VIDEO_API_KEY')}
    payload = {'model': arguments.model, 'prompt': arguments.prompt or ''}
    if image:
        payload['image'] = original['_image_to_data_or_url'](image)
    if arguments.duration:
        payload['seconds'] = arguments.duration
    if arguments.ratio:
        payload['size'] = arguments.ratio
    original['_put_audio'](payload, None, arguments, 'openai-compatible', arguments.model)
    direct = urlparse(endpoint).hostname in ('localhost', '127.0.0.1', '::1')
    result = original['http_request'](endpoint, headers, method='POST', payload=payload, direct=direct)
    output = Path(arguments.output)
    completed = deliver(original, result, endpoint, headers, output, min(arguments.timeout, 300))
    if completed:
        return completed
    task_id = result.get('id') or (result.get('data') or {}).get('id')
    if not isinstance(task_id, str) or not task_id:
        raise ValueError('Video submission did not return an artifact or task id')
    task = original['_poll'](endpoint + '/' + quote(task_id, safe=''), headers,
                             arguments.poll_interval, arguments.timeout, status_path=('status',), direct=direct)
    completed = deliver(original, task, endpoint, headers, output, min(arguments.timeout, 300))
    if not completed:
        raise ValueError('Completed video task did not return content')
    return completed
