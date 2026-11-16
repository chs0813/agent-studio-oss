"""Compatible audio transport; execution credentials and artifact ownership stay outside."""
import json
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        raise ValueError('Authenticated audio requests must not redirect credentials')


def post_audio(endpoint, credential, payload, timeout=180):
    parsed = urllib.parse.urlsplit(endpoint)
    local = parsed.hostname in {'127.0.0.1', 'localhost', '::1'}
    if not parsed.hostname or parsed.username or parsed.password or parsed.scheme not in {'http', 'https'}:
        raise ValueError('Invalid host audio endpoint')
    if parsed.scheme == 'http' and not local:
        raise ValueError('Audio credentials require HTTPS outside loopback')
    if not credential:
        raise ValueError('Missing host audio credential')
    handlers = [NoRedirect()]
    if local:
        handlers.append(urllib.request.ProxyHandler({}))
    opener = urllib.request.build_opener(*handlers)
    request = urllib.request.Request(endpoint, data=json.dumps(payload).encode(), method='POST',
        headers={'Authorization': 'Bearer ' + credential, 'Content-Type': 'application/json'})
    try:
        with opener.open(request, timeout=timeout) as response:
            raw = response.read(128 * 1024 * 1024 + 1)
            if not raw or len(raw) > 128 * 1024 * 1024:
                raise ValueError('Audio response is empty or exceeds the artifact limit')
            receipt = {'endpoint': endpoint, 'model': payload['model'], 'httpStatus': response.status,
                       'outputTransport': 'bytes'}
            for header, field in [('x-agent-gateway-provider', 'resolvedProvider'),
                                  ('x-agent-gateway-model', 'resolvedModel')]:
                value = response.headers.get(header)
                if value:
                    receipt[field] = value
            return raw, receipt
    except urllib.error.HTTPError as error:
        raise ValueError('Audio provider HTTP rejection: ' + str(error.code)) from None
    except urllib.error.URLError:
        raise ValueError('Audio provider transport failed') from None
