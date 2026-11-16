"""Original remote chart semantics under the existing workspace artifact owner."""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import tempfile

from chart_antv import BACKEND, REQUIRES_NETWORK, render_chart
from content_export_files import publish
from content_paths import digest, inside

SKILL = Path(__file__).with_name('vendor') / 'skills/chart-visualization/SKILL.md'


def execute(paths, request):
    if set(request) != {'operation', 'inputPath', 'outputPath'} or request['operation'] != 'charts.render':
        raise ValueError('Use charts.render with inputPath and outputPath only')
    for field in ('inputPath', 'outputPath'):
        value = request[field]
        if not isinstance(value, str) or not value or Path(value).is_absolute() or '..' in Path(value).parts:
            raise ValueError('Use relative paths inside the execution workspace')
    source = paths.workspace_file(request['inputPath'])
    output = inside(paths.workspace, paths.workspace / request['outputPath'])
    if source.suffix.lower() != '.json' or not source.is_file():
        raise ValueError('Use an existing workspace JSON chart specification')
    if output.suffix.lower() != '.png' or output.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Use a new workspace PNG export outside module metadata')
    metadata = output.with_suffix('.chart.json')
    destinations = [output, metadata]
    if any(path.exists() or path.is_symlink() for path in destinations):
        raise ValueError('Chart export already exists; choose a new output name')
    if source.stat().st_size > 1024 * 1024:
        raise ValueError('Chart input exceeds the JSON specification limit')
    body = source.read_bytes()
    payload = json.loads(body)
    if (not isinstance(payload, dict) or not isinstance(payload.get('type'), str)
            or not re.fullmatch(r'[a-z][a-z0-9-]{0,127}', payload['type'])):
        raise ValueError('Use an original AntV chart type identifier')
    if any(field in payload for field in ('endpoint', 'credential', 'apiKey', 'workspace', 'executionHostId')):
        raise ValueError('Chart specifications cannot select transport, credentials or execution owners')
    json.dumps(payload, allow_nan=False)
    image, remote_url = render_chart(payload)
    from PIL import Image, UnidentifiedImageError
    try:
        with Image.open(io.BytesIO(image)) as decoded:
            width, height = decoded.size
            if decoded.format != 'PNG':
                raise ValueError('Chart provider did not return the expected PNG image')
            decoded.verify()
        with Image.open(io.BytesIO(image)) as decoded:
            decoded.thumbnail((480, 320))
            preview = io.BytesIO()
            decoded.convert('RGB').save(preview, format='JPEG', quality=75)
    except (UnidentifiedImageError, OSError) as error:
        raise ValueError('Chart provider did not return a readable image') from error
    if digest(source) != hashlib.sha256(body).hexdigest():
        raise ValueError('Chart input changed during rendering; export was not published')
    result = {'kind': 'chart_export', 'chartType': payload['type'], 'backend': BACKEND,
              'requiresNetwork': REQUIRES_NETWORK, 'inputPath': source.relative_to(paths.workspace).as_posix(),
              'inputSha256': 'sha256:' + hashlib.sha256(body).hexdigest(),
              'sourceSkillSha256': 'sha256:' + digest(SKILL), 'remoteUrl': remote_url,
              'width': width, 'height': height}
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.chart-export-', dir=output.parent) as folder:
        staged_image = Path(folder) / 'chart.png'
        staged_image.write_bytes(image)
        staged_metadata = Path(folder) / 'chart.json'
        staged_metadata.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
        publish([staged_image, staged_metadata], destinations)
    result['files'] = [{'path': path.relative_to(paths.workspace).as_posix(),
                        'mediaType': 'image/png' if path == output else 'application/json',
                        'byteLength': path.stat().st_size, 'sha256': 'sha256:' + digest(path)}
                       for path in destinations]
    encoded = base64.b64encode(preview.getvalue()).decode()
    if len(encoded) < 32000:
        result['previewDataUrl'] = 'data:image/jpeg;base64,' + encoded
    return result
