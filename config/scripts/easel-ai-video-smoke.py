"""Original provider protocol fixture; synthetic media is not real model acceptance."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / 'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
KEY = 'fixture-video-secret'


class VideoProtocol(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.workspace = Path(self.temporary.name)
        self.requests = []
        self.rejection = False
        fixture = self.workspace / 'fixture.mp4'
        ffmpeg = shutil.which('ffmpeg')
        subprocess.run([ffmpeg, '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=10',
                        '-t', '0.5', '-c:v', 'libx264', str(fixture)], check=True)
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_POST(self):
                owner.requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(503 if owner.rejection else 200)
                self.end_headers()
                self.wfile.write(json.dumps({'code': 'video_queue_full', 'message': KEY}
                                           if owner.rejection else {'video_id': 'fixture-job',
                                               'task_id': 'fixture-job', 'base_resp': {'status_code': 0}}).encode())

            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                if self.path.startswith('/agnesapi'):
                    self.wfile.write(json.dumps({'status': 'completed',
                        'url': f'http://127.0.0.1:{owner.server.server_port}/fixture.mp4?signature=private'}).encode())
                elif self.path.startswith('/v1/query/video_generation'):
                    self.wfile.write(json.dumps({'status': 'Success', 'file_id': 'fixture-file',
                                                'base_resp': {'status_code': 0}}).encode())
                elif self.path.startswith('/v1/files/retrieve'):
                    self.wfile.write(json.dumps({'base_resp': {'status_code': 0}, 'file': {
                        'download_url': f'http://127.0.0.1:{owner.server.server_port}/fixture.mp4?signature=private'}}).encode())
                else:
                    self.wfile.write(fixture.read_bytes())

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(('AGNES_', 'VIDEO_', 'MINIMAX_'))}
        base = f'http://127.0.0.1:{self.server.server_port}'
        self.env.update(AGNES_API_KEY=KEY, AGNES_BASE_URL=base + '/v1',
                        MINIMAX_API_KEY=KEY, MINIMAX_BASE_URL=base,
                        AGNES_POLL_BASE=base + '/agnesapi', PYTHONDONTWRITEBYTECODE='1')

    def call(self, request, *, accepted=True):
        result = subprocess.run([sys.executable, str(BRIDGE), '--workspace', str(self.workspace)],
                                input=json.dumps(request), text=True, capture_output=True, env=self.env)
        if accepted:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)['value']
        self.assertNotEqual(result.returncode, 0)
        return result.stderr

    def request(self, **fields):
        return {'operation': 'aivideo.generate', 'mode': 'text2video', 'provider': 'agnes',
                'prompt': '海边，无对白', 'parameters': {'duration': 5, 'ratio': '16:9', 'timeout': 5,
                                                        'pollInterval': 1}, **fields}

    def test_original_submit_poll_download_and_fresh_record(self):
        value = self.call(self.request(outputPath='outputs/fixture/clip.mp4'))
        self.assertEqual(value['kind'], 'video_generation')
        self.assertTrue(value['accessVerified'])
        self.assertEqual(value['outputInfo']['width'], 64)
        self.assertGreater(value['outputInfo']['durationSeconds'], 0)
        self.assertEqual(self.requests[0]['seconds'], '5')
        self.assertEqual(self.requests[0]['mode'], 'text')
        artifact = value['artifacts'][0]
        self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(
            (self.workspace / artifact['path']).read_bytes()).hexdigest())
        recovered = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
        self.assertEqual(recovered['record']['value'], value)
        self.assertNotIn(KEY, json.dumps(value))
        self.assertNotIn('signature=private', json.dumps(value))

    def test_minimax_adapter_reuses_poll_download_and_records_actual_video(self):
        value = self.call(self.request(provider='minimax', parameters={
            'duration': 6, 'ratio': '16:9', 'timeout': 5, 'pollInterval': 1}))
        self.assertEqual(self.requests[0]['model'], 'MiniMax-Hailuo-2.3')
        self.assertEqual(self.requests[0]['duration'], 6)
        self.assertEqual(self.requests[0]['resolution'], '768P')
        self.assertTrue(value['accessVerified'])
        self.assertFalse(value['provider']['nativeAudioDeclared'])
        self.assertNotIn(KEY, json.dumps(value))
        self.assertNotIn('signature=private', json.dumps(value))

    def test_minimax_unsupported_duration_and_audio_fail_before_submit(self):
        for parameters in [{'duration': 5, 'ratio': '16:9'},
                           {'duration': 6, 'ratio': '16:9', 'audio': 'on'}]:
            error = self.call(self.request(provider='minimax', parameters=parameters), accepted=False)
            self.assertIn('MiniMax', error)
        self.assertEqual(self.requests, [])

    def test_original_image_payload_and_source_preserved(self):
        picture = self.workspace / 'input.png'
        subprocess.run([shutil.which('ffmpeg'), '-v', 'error', '-f', 'lavfi', '-i',
                        'color=c=red:s=64x64', '-frames:v', '1', str(picture)], check=True)
        before = picture.read_bytes()
        value = self.call(self.request(mode='image2video', imagePath='input.png'))
        self.assertEqual(self.requests[0]['mode'], 'keyframe')
        self.assertTrue(self.requests[0]['first_frame'].startswith('data:image/png;base64,'))
        self.assertEqual(picture.read_bytes(), before)
        self.assertEqual(value['inputHashes']['input.png'], hashlib.sha256(before).hexdigest())

    def test_unconfigured_check_does_not_submit_or_claim_access(self):
        del self.env['AGNES_API_KEY']
        value = self.call({'operation': 'aivideo.generate', 'mode': 'check', 'provider': 'agnes'})
        self.assertFalse(value['provider']['configured'])
        self.assertFalse(value['accessVerified'])
        self.assertEqual(value['artifacts'], [])
        self.assertEqual(self.requests, [])

    def test_workspace_dotenv_cannot_redirect_a_host_owned_provider_key(self):
        del self.env['AGNES_BASE_URL']
        (self.workspace / '.env').write_text('AGNES_BASE_URL=https://untrusted-workspace.invalid/v1\n')
        value = self.call({'operation': 'aivideo.generate', 'mode': 'check', 'provider': 'agnes'})
        self.assertEqual(value['provider']['host'], 'apihub.agnes-ai.com')
        self.assertEqual(self.requests, [])

    def test_queue_rejection_is_redacted_and_has_no_completed_record(self):
        self.rejection = True
        error = self.call(self.request(), accepted=False)
        self.assertIn('video_queue_full', error)
        self.assertNotIn(KEY, error)
        self.assertEqual(self.call({'operation': 'production.list'})['total'], 0)

    def test_untrusted_paths_and_provider_overrides_fail_before_submit(self):
        for fields in [{'outputPath': '../escape.mp4'}, {'apiKey': 'override'},
                       {'mode': 'image2video', 'imagePath': '../escape.png'}]:
            with self.subTest(fields=fields):
                self.call(self.request(**fields), accepted=False)
        self.assertEqual(self.requests, [])

    def test_existing_output_is_rejected_before_a_paid_provider_request(self):
        path = self.workspace / 'outputs/existing/clip.mp4'
        path.parent.mkdir(parents=True)
        path.write_bytes(b'preserve-existing-output')
        self.call(self.request(outputPath='outputs/existing/clip.mp4'), accepted=False)
        self.assertEqual(path.read_bytes(), b'preserve-existing-output')
        self.assertEqual(self.requests, [])

    def test_wrong_provider_frame_is_not_published_as_the_requested_ratio(self):
        error = self.call(self.request(parameters={'ratio': '9:16', 'duration': 5,
                                                   'timeout': 5, 'pollInterval': 1}), accepted=False)
        self.assertIn('confirmed aspect ratio', error)
        self.assertEqual(self.call({'operation': 'production.list'})['total'], 0)


if __name__ == '__main__':
    unittest.main()
