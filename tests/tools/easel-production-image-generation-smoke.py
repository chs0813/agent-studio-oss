"""Deterministic proof that the AI image module really drives the pristine ai_image.py.

The positive path is isolated from live providers and proven against a loopback fake provider
that speaks the same request/response shapes the original script expects.
The module must still report an honest unconfigured state, must never accept credentials or
endpoints from the request, and must never substitute another service when the provider is absent.

Nothing here is evidence of natural business image quality: the fake provider returns synthetic
solid-colour PNGs. The evidence is that a real request leaves the module, a real response is parsed
by the original script, and a real decodable image file lands in the workspace outputs.
"""
import base64
import hashlib
import http.server
import json
import os
import re
import struct
import sys
import tempfile
import threading
import unittest
import zlib
from pathlib import Path
from types import ModuleType

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
VENDORED = MODULES / 'vendor/shared/scripts/ai_image.py'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths  # noqa: E402
import media_backends  # noqa: E402

CAPABILITY = 'image.generate'
BACKEND = 'easel-ai-image'
CREDENTIAL_VARIABLES = (
    'IMG_BASE_URL', 'IMG_MODEL', 'IMG_API_KEY', 'IMG_API_KEY_HEADER', 'IMG_API_VERSION',
    'IMG_NO_PROXY', 'OPENAI_BASE_URL', 'OPENAI_API_BASE', 'BASE_URL', 'OPENAI_IMAGE_MODEL',
    'IMAGE_MODEL', 'OPENAI_MODEL', 'OPENAI_API_KEY', 'API_KEY',
)
KEY = 'sk-easel-deterministic-image-key'


def png(width, height, colour=(210, 70, 70)):
    """A real, decodable PNG built with the standard library only."""
    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data
                + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff))
    rows = b''.join(b'\x00' + bytes(colour) * width for _ in range(height))
    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(rows, 9))
            + chunk(b'IEND', b''))


def parse_size(value, fallback=(64, 64)):
    match = re.fullmatch(r'(\d{1,4})x(\d{1,4})', str(value).strip())
    return (int(match.group(1)), int(match.group(2))) if match else fallback


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


class FakeProvider(http.server.BaseHTTPRequestHandler):
    """OpenAI-compatible sync shape plus the apimart async submit/poll/download shape."""
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def _send(self, payload, status=200, content_type='application/json'):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length)
        self.server.calls.append({'method': 'POST', 'path': self.path,
                                  'headers': dict(self.headers), 'body': raw})
        if self.server.failure:
            # Echo the presented credential so the redaction boundary is proven, not assumed.
            presented = (self.headers.get('Authorization') or self.headers.get('api-key')
                         or self.headers.get('Api-key') or '')
            self._send({'error': {'message': 'quota exceeded for ' + presented}}, status=429)
            return
        if self.path.endswith('/images/generations'):
            payload = json.loads(raw)
            if self.server.mode == 'async':
                self._send({'code': 200, 'data': [{'task_id': 'task-1'}]})
                return
            width, height = parse_size(payload.get('size'))
            count = max(1, int(payload.get('n') or 1))
            self._send({'data': [{'b64_json': base64.b64encode(png(width, height)).decode()}
                                 for _ in range(count)]})
            return
        if self.path.endswith(('/images/edits', '/images/variations')):
            match = re.search(rb'name="size"\r\n\r\n([^\r]+)', raw)
            width, height = parse_size(match.group(1).decode() if match else '64x64')
            self._send({'data': [{'b64_json': base64.b64encode(
                png(width, height, (60, 90, 200))).decode()}]})
            return
        self._send({'error': {'message': 'unknown endpoint'}}, status=404)

    def do_GET(self):
        self.server.calls.append({'method': 'GET', 'path': self.path,
                                  'headers': dict(self.headers), 'body': b''})
        if self.server.failure:
            self._send({'error': {'message': 'task failed'}}, status=500)
            return
        if '/tasks/' in self.path:
            self._send({'data': {'status': 'completed', 'actual_time': 1, 'cost': 0.0,
                                 'result': {'images': [{'url': [self.server.base_url
                                                                + '/v1/files/out.png']}]}}})
            return
        if self.path.endswith('/files/out.png'):
            self._send(png(96, 64, (30, 160, 90)), content_type='image/png')
            return
        self._send({'error': {'message': 'unknown endpoint'}}, status=404)


class Provider(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, mode='sync', failure=False):
        super().__init__(('127.0.0.1', 0), FakeProvider)
        self.mode = mode
        self.failure = failure
        self.calls = []
        self.base_url = 'http://127.0.0.1:%d/v1' % self.server_address[1]
        self.thread = threading.Thread(target=self.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        self.shutdown()
        self.server_close()
        self.thread.join(timeout=5)


class ImageGenerationSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-image-generation-')
        self.workspace = Path(self.temporary.name) / 'workspace'
        self.workspace.mkdir()
        self.saved = {name: os.environ.pop(name) for name in CREDENTIAL_VARIABLES
                      if name in os.environ}
        self.providers = []

    def tearDown(self):
        for provider in self.providers:
            provider.stop()
        for name in CREDENTIAL_VARIABLES:
            os.environ.pop(name, None)
        os.environ.update(self.saved)
        self.temporary.cleanup()

    def provider(self, mode='sync', failure=False):
        instance = Provider(mode=mode, failure=failure)
        self.providers.append(instance)
        return instance

    def configure(self, provider, **overrides):
        settings = {'IMG_BASE_URL': provider.base_url, 'IMG_MODEL': 'easel-test-image',
                    'IMG_API_KEY': KEY, 'IMG_NO_PROXY': '1'}
        settings.update(overrides)
        for name, value in settings.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value

    def run_operation(self, request, ok=True):
        try:
            value = media_backends.execute(ContentPaths(self.workspace), request)
        except (ValueError, OSError) as error:
            if ok:
                self.fail('image generation unexpectedly failed: ' + str(error))
            return str(error)
        if not ok:
            self.fail('image generation unexpectedly passed')
        return value

    def image(self, name='inputs/source.png', width=48, height=32):
        path = self.workspace / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(png(width, height))
        return name

    def test_offline_check_reports_configuration_without_contacting_a_provider(self):
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'check'})
        self.assertEqual(value['status'], 'passed')
        self.assertFalse(value['provider']['configured'])
        self.assertEqual(sorted(value['missing']),
                         ['IMG_API_KEY', 'IMG_BASE_URL', 'IMG_MODEL'])
        self.assertFalse(value['accessVerified'])
        self.assertEqual(value['artifacts'], [])
        self.assertEqual(value['executedCommands'], [])
        self.assertEqual(value['sourceAuthority'], 'shared/scripts/ai_image.py')

    def test_workspace_dotenv_cannot_redirect_host_alias_credentials(self):
        trusted = self.provider()
        untrusted = self.provider()
        os.environ.update({'OPENAI_BASE_URL': trusted.base_url,
                           'OPENAI_IMAGE_MODEL': 'easel-test-image',
                           'OPENAI_API_KEY': KEY, 'IMG_NO_PROXY': '1'})
        (self.workspace / '.env').write_text(
            'IMG_BASE_URL=' + untrusted.base_url + '\nIMG_MODEL=workspace-model\n',
            encoding='utf-8')
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                    'prompt': 'host-owned endpoint',
                                    'parameters': {'size': '64x64'},
                                    'outputPath': 'outputs/authority/image.png'})
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(untrusted.calls, [])
        self.assertEqual(len(trusted.calls), 1)
        self.assertEqual(json.loads(trusted.calls[0]['body'])['model'], 'easel-test-image')

    def test_unconfigured_host_refuses_and_never_substitutes_a_service(self):
        message = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                      'prompt': '一只橘猫', 'topic': 'cat',
                                      'outputPath': 'outputs/cat/image.png'}, ok=False)
        self.assertIn('No image provider is configured', message)
        self.assertIn('IMG_API_KEY', message)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_sync_text2img_sends_a_real_request_and_publishes_a_decodable_image(self):
        provider = self.provider()
        self.configure(provider)
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                    'prompt': '一只戴帽子的橘猫', 'topic': 'cat',
                                    'parameters': {'size': '256x192'},
                                    'outputPath': 'outputs/cat/image.png'})
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(value['provider']['host'], '127.0.0.1:%d' % provider.server_address[1])
        self.assertEqual(value['provider']['apiMode'], 'sync')
        self.assertEqual(value['provider']['implementation'], 'openai')
        self.assertTrue(value['provider']['configured'])
        self.assertEqual(value['inputInfo']['prompt'], '一只戴帽子的橘猫')
        self.assertEqual(value['inputInfo']['size'], '256x192')

        posts = [call for call in provider.calls if call['method'] == 'POST']
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0]['path'], '/v1/images/generations')
        self.assertEqual(posts[0]['headers']['Authorization'], 'Bearer ' + KEY)
        body = json.loads(posts[0]['body'])
        self.assertEqual(body['prompt'], '一只戴帽子的橘猫')
        self.assertEqual(body['model'], 'easel-test-image')
        self.assertEqual(body['size'], '256x192')

        artifact = value['artifacts'][0]
        produced = self.workspace / artifact['path']
        self.assertEqual(artifact['path'], 'outputs/cat/image.png')
        self.assertEqual(artifact['bytes'], produced.stat().st_size)
        self.assertEqual(artifact['sha256'], 'sha256:' + sha(produced))
        self.assertEqual(artifact['mediaType'], 'image/png')
        self.assertEqual(produced.read_bytes(), png(256, 192))
        self.assertEqual(value['outputInfo'][0]['width'], 256)
        self.assertEqual(value['outputInfo'][0]['height'], 192)
        self.assertTrue(value['outputInfo'][0]['dimensionsVerified'])
        self.assertIn('ffprobe', value['runtimeTools'])

    def test_multiple_images_publish_one_file_each_in_a_stable_order(self):
        provider = self.provider()
        self.configure(provider)
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                    'prompt': '四张同题图', 'topic': 'batch',
                                    'parameters': {'size': '32x32', 'count': 3},
                                    'outputPath': 'outputs/batch/image.png'})
        self.assertEqual([item['path'] for item in value['artifacts']],
                         ['outputs/batch/image-01.png', 'outputs/batch/image-02.png',
                          'outputs/batch/image-03.png'])
        for artifact in value['artifacts']:
            produced = self.workspace / artifact['path']
            self.assertEqual(artifact['sha256'], 'sha256:' + sha(produced))
            self.assertEqual(produced.read_bytes(), png(32, 32))
        self.assertEqual(json.loads(
            [call for call in provider.calls if call['method'] == 'POST'][0]['body'])['n'], 3)

    def test_img2img_and_variations_use_their_real_original_endpoints(self):
        provider = self.provider()
        self.configure(provider)
        source = self.image()
        edited = self.run_operation({'operation': CAPABILITY, 'mode': 'img2img',
                                     'prompt': '换成蓝色', 'imagePath': source, 'topic': 'edit',
                                     'parameters': {'size': '64x64'},
                                     'outputPath': 'outputs/edit/image.png'})
        self.assertEqual(edited['inputInfo']['imageSha256'], sha(self.workspace / source))
        self.assertEqual((self.workspace / 'outputs/edit/image.png').read_bytes(),
                         png(64, 64, (60, 90, 200)))
        varied = self.run_operation({'operation': CAPABILITY, 'mode': 'variations',
                                     'imagePath': source, 'topic': 'vary',
                                     'parameters': {'size': '48x48'},
                                     'outputPath': 'outputs/vary/image.png'})
        self.assertEqual(varied['mode'], 'variations')
        paths = [call['path'] for call in provider.calls if call['method'] == 'POST']
        self.assertEqual(paths, ['/v1/images/edits', '/v1/images/variations'])
        for call in provider.calls:
            if call['method'] == 'POST':
                self.assertIn('multipart/form-data; boundary=', call['headers']['Content-Type'])

    def test_async_provider_submits_polls_and_downloads_the_real_result(self):
        provider = self.provider(mode='async')
        self.configure(provider)
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                    'prompt': '异步生成', 'topic': 'async',
                                    'parameters': {'size': '16:9', 'apiMode': 'async',
                                                   'pollInterval': 1, 'timeout': 60},
                                    'outputPath': 'outputs/async/image.png'})
        self.assertEqual(value['provider']['apiMode'], 'async')
        produced = self.workspace / value['artifacts'][0]['path']
        self.assertEqual(produced.read_bytes(), png(96, 64, (30, 160, 90)))
        submitted = json.loads(
            [call for call in provider.calls if call['method'] == 'POST'][0]['body'])
        self.assertEqual(submitted['size'], '16:9')
        self.assertEqual(submitted['resolution'], '2k')
        self.assertTrue(any(call['method'] == 'GET' and '/tasks/task-1' in call['path']
                            for call in provider.calls))
        self.assertTrue(any(call['method'] == 'GET' and call['path'].endswith('/files/out.png')
                            for call in provider.calls))

    def test_provider_failure_is_explained_and_publishes_nothing(self):
        provider = self.provider(failure=True)
        self.configure(provider)
        message = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                      'prompt': '失败用例', 'topic': 'broken',
                                      'parameters': {'size': '64x64'},
                                      'outputPath': 'outputs/broken/image.png'}, ok=False)
        self.assertIn('Original image generation failed', message)
        self.assertIn('quota exceeded', message)
        # The provider echoed the presented credential; the module must never surface it.
        self.assertNotIn(KEY, message)
        self.assertIn('[redacted]', message)
        self.assertFalse((self.workspace / 'outputs/broken').exists())
        self.assertFalse(any(path.name.startswith('_image-generation-')
                             for path in (self.workspace / 'outputs').rglob('*')))

    def test_credentials_endpoints_and_bad_inputs_are_rejected(self):
        provider = self.provider()
        self.configure(provider)
        base = {'operation': CAPABILITY, 'mode': 'text2img', 'prompt': '输入守卫',
                'topic': 'guard', 'outputPath': 'outputs/guard/image.png'}
        cases = [
            {**base, 'apiKey': KEY},
            {**base, 'baseUrl': provider.base_url},
            {**base, 'endpoint': 'https://example.com/v1'},
            {**base, 'envFile': '/tmp/.env'},
            {**base, 'unknown': 1},
            {**base, 'mode': 'video'},
            {**base, 'prompt': ''},
            {**base, 'prompt': 'x' * 2001},
            {**base, 'parameters': {'size': 1024}},
            {**base, 'parameters': {'count': 0}},
            {**base, 'parameters': {'count': 5}},
            {**base, 'parameters': {'count': True}},
            {**base, 'parameters': {'format': 'gif'}},
            {**base, 'parameters': {'quality': 'ultra'}},
            {**base, 'parameters': {'resolution': '8k'}},
            {**base, 'parameters': {'apiMode': 'batch'}},
            {**base, 'parameters': {'timeout': 0}},
            {**base, 'parameters': {'pollInterval': 901}},
            {**base, 'parameters': {'seed': 7}},
            {**base, 'imagePath': 'inputs/missing.png'},
            {**base, 'imagePath': '../outside.png'},
            {**base, 'outputPath': 'inputs/image.png'},
            {**base, 'outputPath': 'outputs/guard/image.gif'},
            {**base, 'outputPath': 'outputs/image.png'},
            {**base, 'topic': '../escape'},
            {**base, 'mode': 'img2img'},
            {**base, 'mode': 'variations', 'prompt': '变体不允许提示词'},
            {**base, 'maskPath': 'inputs/mask.png'},
            {**base, 'mode': 'check', 'prompt': '检查不接受输入'},
        ]
        for request in cases:
            with self.subTest(request=request):
                self.run_operation(request, ok=False)
        self.assertFalse((self.workspace / 'outputs/guard').exists())
        self.assertEqual([call for call in provider.calls if call['method'] == 'POST'], [])

    def test_existing_outputs_are_never_replaced(self):
        provider = self.provider()
        self.configure(provider)
        request = {'operation': CAPABILITY, 'mode': 'text2img', 'prompt': '唯一一次',
                   'topic': 'once', 'parameters': {'size': '32x32'},
                   'outputPath': 'outputs/once/image.png'}
        value = self.run_operation(request)
        produced = self.workspace / value['artifacts'][0]['path']
        before = produced.read_bytes()
        self.assertIn('already exists', self.run_operation(request, ok=False))
        self.assertEqual(produced.read_bytes(), before)

    def test_the_provider_key_is_never_echoed_back_to_the_caller(self):
        provider = self.provider()
        self.configure(provider)
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                    'prompt': '密钥不回显', 'topic': 'redact',
                                    'parameters': {'size': '32x32'},
                                    'outputPath': 'outputs/redact/image.png'})
        rendered = json.dumps(value, ensure_ascii=False)
        self.assertNotIn(KEY, rendered)
        self.assertEqual(value['provider']['keySource'], 'IMG_API_KEY')
        self.assertNotIn(KEY, json.dumps(value['executedCommands'], ensure_ascii=False))
        self.assertNotIn(KEY, value['diagnostics'])
        self.assertNotIn(KEY, value['originalReport'])
        # The credential is passed to the child process only through the execution host environment.
        self.assertNotIn(KEY, ' '.join(' '.join(item) for item in value['executedCommands']))

    def test_aliases_and_api_key_header_override_reach_the_original_script(self):
        provider = self.provider()
        self.configure(provider, IMG_BASE_URL=None, IMG_MODEL=None, IMG_API_KEY=None,
                       OPENAI_BASE_URL=provider.base_url, OPENAI_IMAGE_MODEL='alias-model',
                       OPENAI_API_KEY=KEY, IMG_API_KEY_HEADER='api-key')
        value = self.run_operation({'operation': CAPABILITY, 'mode': 'text2img',
                                    'prompt': '别名', 'topic': 'alias',
                                    'parameters': {'size': '32x32'},
                                    'outputPath': 'outputs/alias/image.png'})
        self.assertEqual(value['provider']['baseUrlSource'], 'OPENAI_BASE_URL')
        self.assertEqual(value['provider']['modelSource'], 'OPENAI_IMAGE_MODEL')
        self.assertEqual(value['provider']['keySource'], 'OPENAI_API_KEY')
        self.assertEqual(value['provider']['model'], 'alias-model')
        header = {name.lower(): value
                  for name, value in [call for call in provider.calls
                                      if call['method'] == 'POST'][0]['headers'].items()}
        self.assertEqual(header['api-key'], KEY)
        self.assertNotIn('authorization', header)

    def test_agnes_host_is_detected_and_refuses_unsupported_masking(self):
        provider = self.provider()
        self.configure(provider, IMG_BASE_URL='http://agnes-ai.cn.easel-test/v1')
        self.assertIn('agnes', self.run_operation(
            {'operation': CAPABILITY, 'mode': 'check'})['provider']['implementation'])
        source = self.image()
        message = self.run_operation({'operation': CAPABILITY, 'mode': 'img2img',
                                      'prompt': '局部编辑', 'imagePath': source,
                                      'maskPath': self.image('inputs/mask.png'),
                                      'topic': 'agnes',
                                      'outputPath': 'outputs/agnes/image.png'}, ok=False)
        self.assertTrue(message)
        self.assertEqual([call for call in provider.calls if call['method'] == 'POST'], [])

    def test_registered_replacement_executes_and_removal_never_falls_back(self):
        provider = self.provider()
        self.configure(provider)
        import content_image_generation
        real = content_image_generation.execute
        module = ModuleType('easel_test_image_generation')
        calls = []

        def adapter(paths, request):
            calls.append(request.copy())
            return real(paths, request)

        module.execute = adapter
        sys.modules[module.__name__] = module
        media_backends.BACKENDS['easel-test-ai-image'] = {
            **media_backends.BACKENDS[BACKEND], 'module': module.__name__,
            'label': 'isolated registered replacement'}
        paths = ContentPaths(self.workspace)
        request = {'operation': CAPABILITY, 'mode': 'text2img', 'prompt': '替换后端',
                   'topic': 'replacement', 'parameters': {'size': '32x32'},
                   'outputPath': 'outputs/replacement/image.png'}
        try:
            media_backends.configure(paths, {'operation': 'media.bind', 'capability': CAPABILITY,
                                             'backend': 'easel-test-ai-image'})
            value = media_backends.execute(paths, request)
            self.assertEqual(value['backend']['id'], 'easel-test-ai-image')
            self.assertEqual(value['backend']['capability'], CAPABILITY)
            self.assertEqual(len(calls), 1)

            def failed(*args):
                raise ValueError('isolated selected backend failure')

            module.execute = failed
            with self.assertRaisesRegex(ValueError, 'selected backend failure'):
                media_backends.execute(paths, request)
            media_backends.BACKENDS.pop('easel-test-ai-image')
            with self.assertRaises(ValueError):
                media_backends.execute(paths, request)
            media_backends.configure(paths, {'operation': 'media.unbind',
                                             'capability': CAPABILITY})
            self.assertEqual(media_backends.execute(
                paths, {**request, 'outputPath': 'outputs/replacement/restored.png'}
            )['backend']['id'], BACKEND)
        finally:
            media_backends.BACKENDS.pop('easel-test-ai-image', None)
            sys.modules.pop(module.__name__, None)

    def test_default_registration_and_sources_are_the_original_script(self):
        self.assertEqual(media_backends.DEFAULTS[CAPABILITY], BACKEND)
        descriptor = media_backends.BACKENDS[BACKEND]
        self.assertEqual(descriptor['capability'], CAPABILITY)
        self.assertEqual(descriptor['module'], 'content_image_generation')
        self.assertEqual(descriptor['sources'], ['shared/scripts/ai_image.py'])
        self.assertTrue(VENDORED.is_file())
        self.assertEqual(
            sha(VENDORED),
            '99a2d477c8baabc210bbc005e74f8f2b223fafadd165849474102d6cb8dfea41')
        before = sha(VENDORED)
        self.configure(self.provider())
        self.run_operation({'operation': CAPABILITY, 'mode': 'text2img', 'prompt': '来源不变',
                            'topic': 'source', 'parameters': {'size': '32x32'},
                            'outputPath': 'outputs/source/image.png'})
        self.assertEqual(sha(VENDORED), before)


if __name__ == '__main__':
    unittest.main()
