"""Original AntV provider; workspace publication and credentials stay outside."""
import json
import urllib.error
import urllib.parse
import urllib.request

from media_http import NoRedirect

ENDPOINT = 'https://antv-studio.alipay.com/api/gpt-vis'
BACKEND = 'antv-gpt-vis'
REQUIRES_NETWORK = True
MAX_IMAGE_BYTES = 32 * 1024 * 1024


def image_url(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError('Chart provider did not return an image URL')
    parsed = urllib.parse.urlsplit(value)
    if (parsed.scheme != 'https' or parsed.hostname not in
            {'mdn.alipayobjects.com', 'gw.alipayobjects.com'} or
            parsed.username or parsed.password or parsed.port not in {None, 443}):
        raise ValueError('Chart image must use the original provider HTTPS image host')
    return value


def render_chart(payload):
    body = json.dumps({**payload, 'source': 'chart-visualization-skills'}, allow_nan=False).encode()
    opener = urllib.request.build_opener(NoRedirect())
    request = urllib.request.Request(ENDPOINT, data=body, method='POST',
                                    headers={'Content-Type': 'application/json'})
    try:
        with opener.open(request, timeout=40) as response:
            raw = response.read(512 * 1024 + 1)
        if len(raw) > 512 * 1024:
            raise ValueError('Chart provider response exceeded the metadata limit')
        receipt = json.loads(raw)
        if not isinstance(receipt, dict) or receipt.get('success') is not True:
            raise ValueError('Original AntV provider could not generate this chart')
        url = image_url(receipt.get('resultObj'))
        with opener.open(urllib.request.Request(url), timeout=30) as response:
            image = response.read(MAX_IMAGE_BYTES + 1)
        if not image or len(image) > MAX_IMAGE_BYTES:
            raise ValueError('Chart image is empty or exceeds the artifact limit')
        return image, url
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as error:
        status = error.code if isinstance(error, urllib.error.HTTPError) else 'unavailable'
        raise ValueError(f'Original AntV chart provider failed ({status}); no export was published') from error
