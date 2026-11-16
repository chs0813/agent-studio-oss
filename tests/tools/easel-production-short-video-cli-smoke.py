"""Real short-video composition through the registered media owner.

Synthetic fixtures do not prove natural business quality. The narration is real TTS output: a live
Edge run through the existing bridge when the host can reach it, otherwise the archived accepted
delivery. Burn-in cases assert the documented libass dependency instead of silently substituting
another implementation.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
BRIDGE = MODULES / 'content_bridge.py'
FIXTURES = Path(__file__).with_name('easel-production-short-video-fixtures.py')
VERIFIER = Path(__file__).with_name('easel-production-short-video-outputs.py')
NARRATION_TEXT = '这是短视频配音第一句。第二句稍长一些用于核对时长。第三句结束。'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths  # noqa: E402
import media_backends  # noqa: E402


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


class ShortVideoSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-short-video-')
        self.workspace = Path(self.temporary.name) / 'workspace'
        self.workspace.mkdir()
        self.environment = {**os.environ, 'VOICE_PROVIDER': '', 'PYTHONDONTWRITEBYTECODE': '1'}
        subprocess.run([sys.executable, str(FIXTURES), '--workspace', str(self.workspace)],
                       check=True, env=self.environment)
        self.source = json.loads((self.workspace / 'short-video-source.json').read_text())

    def tearDown(self):
        self.temporary.cleanup()

    def compose(self, request, ok=True):
        try:
            value = media_backends.execute(ContentPaths(self.workspace), request)
        except (ValueError, OSError) as error:
            if ok:
                self.fail('short video unexpectedly failed: ' + str(error))
            return str(error)
        if not ok:
            self.fail('short video unexpectedly passed')
        return value

    def narration(self):
        """Produce real narration and cues, preferring a live Edge run over the archived delivery."""
        voice = self.workspace / 'outputs/voice'
        voice.mkdir(parents=True, exist_ok=True)
        request = {'operation': 'tts.run', 'mode': 'speak', 'text': NARRATION_TEXT,
                   'parameters': {'engine': 'edge', 'voice': 'zh-CN-XiaoxiaoNeural'},
                   'outputPath': 'outputs/voice/narration.mp3',
                   'subtitlePath': 'outputs/voice/narration.srt'}
        run = subprocess.run([sys.executable, str(BRIDGE), '--workspace', str(self.workspace)],
                             input=json.dumps(request), capture_output=True, text=True,
                             env=self.environment)
        origin = 'live-edge-tts'
        if run.returncode:
            origin = 'archived-verified-tts'
            for suffix in ('.mp3', '.srt'):
                shutil.copyfile(self.workspace / 'inputs' / ('prior-narration' + suffix),
                                voice / ('narration' + suffix))
        return {'origin': origin, 'liveRunFailed': bool(run.returncode),
                'liveStderr': run.stderr.strip()[-500:],
                'path': 'outputs/voice/narration.mp3', 'sha256': sha(voice / 'narration.mp3'),
                'cuesPath': 'outputs/voice/narration.srt', 'cuesSha256': sha(voice / 'narration.srt')}

    def test_real_composition_chain_and_independent_media_verification(self):
        narration = self.narration()
        rows = []
        for case in self.source['cases']:
            with self.subTest(case=case['key']):
                rows.append({'key': case['key'], 'value': self.compose(case['request'])})
        results = self.workspace / 'short-video-results.json'
        results.write_text(json.dumps({'narration': narration, 'results': rows},
                                      ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        verified = subprocess.run([sys.executable, str(VERIFIER), '--workspace', str(self.workspace)],
                                  capture_output=True, text=True, env=self.environment)
        self.assertEqual(verified.returncode, 0, verified.stdout + verified.stderr)
        # The real chain is traceable: narration, cues and the composed film all carry hashes.
        by_key = {row['key']: row['value'] for row in rows}
        self.assertEqual(by_key['images-narration-track']['inputInfo']['narration']['sha256'],
                         narration['sha256'])
        self.assertTrue(all(row['value']['status'] == 'passed' for row in rows))

    def test_interrupted_composition_reuses_verified_shot(self):
        import content_short_video
        request = {'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '320x568',
                   'shots': [{'imagePath': 'inputs/01-red.png', 'duration': 0.4,
                              'motion': 'static'},
                             {'imagePath': 'inputs/02-blue.png', 'duration': 0.4,
                              'motion': 'static'}],
                   'parameters': {'resume': True}, 'outputPath': 'outputs/resumed.mp4'}
        loader = content_short_video.load_assembler

        def interrupt(original, workspace):
            loaded = loader(original, workspace)
            namespace = loaded['cmd_assemble'].__globals__
            render = namespace['_make_shot_clip']
            calls = 0

            def interrupted(*args, **kwargs):
                nonlocal calls
                calls += 1
                if calls == 2:
                    raise RuntimeError('intentional interruption after first real shot')
                return render(*args, **kwargs)

            namespace['_make_shot_clip'] = interrupted
            return loaded

        with patch.object(content_short_video, 'load_assembler', interrupt):
            with self.assertRaisesRegex(RuntimeError, 'intentional interruption'):
                self.compose(request)
        self.assertFalse((self.workspace / 'outputs/resumed.mp4').exists())
        checkpoints = list(self.workspace.glob('outputs/**/checkpoints.json'))
        self.assertEqual(len(checkpoints), 1)
        result = self.compose(request)
        self.assertIn('已核验并复用分镜 1/2', result['diagnostics'])
        self.assertEqual(result['outputInfo']['width'], 320)
        self.assertGreater(result['artifacts'][0]['bytes'], 0)
        before = sha(self.workspace / 'outputs/resumed.mp4')
        self.compose(request, ok=False)
        self.assertEqual(sha(self.workspace / 'outputs/resumed.mp4'), before)

    def libass(self):
        """Read the selected FFmpeg's real filter list instead of inferring it from a run."""
        from video_runtime import tools
        selected = tools('VIDEO')
        listing = subprocess.run([selected['ffmpeg']['path'], '-hide_banner', '-filters'],
                                 capture_output=True, text=True, check=True).stdout
        names = {line.split()[1] for line in listing.splitlines() if len(line.split()) >= 3}
        return 'subtitles' in names, selected

    def test_libass_dependent_burn_and_selftest_are_truthful(self):
        available, _ = self.libass()
        burn = {'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '320x240',
                'shots': [{'imagePath': 'inputs/01-red.png', 'caption': '字幕'}],
                'outputPath': 'outputs/burn/burned.mp4'}
        if available:
            value = self.compose(burn)
            self.assertTrue(value['subtitleBurnIn'])
            self.assertEqual(value['subtitleDelivery'], 'burn')
            self.assertEqual(value['subtitleCueCount'], 1)
            self.assertEqual(
                self.compose({'operation': 'shortvideo.run', 'mode': 'selftest'})['status'],
                'passed')
        else:
            message = self.compose(burn, ok=False)
            self.assertIn('libass', message)
            self.assertIn('subtitleDelivery track', message)
            self.assertIn('libass', self.compose(
                {'operation': 'shortvideo.run', 'mode': 'selftest'}, ok=False))
            self.assertFalse((self.workspace / 'outputs/burn').exists())

    def test_track_delivery_is_a_real_stream_and_never_claims_burn(self):
        narration = self.narration()
        value = self.compose({
            'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '720x1280',
            'shots': [{'imagePath': 'inputs/01-red.png'}, {'imagePath': 'inputs/02-blue.png'}],
            'narrationPath': 'outputs/voice/narration.mp3',
            'subtitlePath': 'outputs/voice/narration.srt',
            'parameters': {'subtitleDelivery': 'track'},
            'outputPath': 'outputs/track/final.mp4'})
        self.assertEqual(value['subtitleDelivery'], 'track')
        self.assertFalse(value['subtitleBurnIn'])
        self.assertEqual(value['outputInfo']['subtitleCodec'], 'mov_text')
        self.assertEqual(value['inputInfo']['subtitle']['sha256'], narration['cuesSha256'])
        self.assertIsNone(value['subtitleCueCount'])

    def test_captions_are_only_burned_and_require_libass(self):
        message = self.compose({
            'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '320x240',
            'shots': [{'imagePath': 'inputs/01-red.png', 'caption': '第一句'}],
            'subtitlePath': 'inputs/prior-narration.srt',
            'parameters': {'subtitleDelivery': 'track'},
            'outputPath': 'outputs/track/captions.mp4'}, ok=False)
        self.assertIn('captions are burned', message)
        self.assertFalse((self.workspace / 'outputs/track').exists())

    def test_invalid_inputs_missing_dependencies_and_no_overwrite(self):
        base = {'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '720x1280',
                'shots': [{'imagePath': 'inputs/01-red.png'}],
                'outputPath': 'outputs/guard/final.mp4'}
        cases = [
            {key: item for key, item in base.items() if key != 'size'},
            {**base, 'size': '721x1280'},
            {**base, 'size': '720x0'},
            {**base, 'unknown': 1},
            {**base, 'shots': []},
            {**base, 'shots': [{'imagePath': 'inputs/missing.png'}]},
            {**base, 'shots': [{'imagePath': '../outside.png'}]},
            {**base, 'shots': [{'imagePath': 'inputs/01-red.png', 'videoPath': 'inputs/native.mp4'}]},
            {**base, 'shots': [{'duration': 1}]},
            {**base, 'shots': [{'imagePath': 'inputs/01-red.png', 'motion': 'spin'}]},
            {**base, 'shots': [{'imagePath': 'inputs/01-red.png', 'audioMode': 'native'}]},
            {**base, 'shots': [{'imagePath': 'inputs/01-red.png', 'duration': True}]},
            {**base, 'shots': [{'imagePath': 'inputs/01-red.png', 'duration': 0}]},
            {**base, 'narrationPath': 'inputs/missing.mp3'},
            {**base, 'narrationPath': 'inputs/01-red.png'},
            {**base, 'bgmPath': 'inputs/01-red.png'},
            {**base, 'subtitlePath': 'inputs/01-red.png'},
            {**base, 'subtitlePath': 'inputs/prior-narration.srt',
             'parameters': {'subtitleDelivery': 'soft'}},
            {**base, 'parameters': {'subtitleDelivery': 'track'}},
            {**base, 'parameters': {'zoom': 2}},
            {**base, 'outputPath': 'inputs/final.mp4'},
            {**base, 'outputPath': 'outputs/guard/final.wav'},
            {**base, 'workspacePath': '/other'},
        ]
        for request in cases:
            with self.subTest(request=request):
                self.compose(request, ok=False)
        self.assertFalse((self.workspace / 'outputs/guard').exists())
        value = self.compose(base)
        produced = self.workspace / value['artifacts'][0]['path']
        before = produced.read_bytes()
        self.assertIn('already exists', self.compose(base, ok=False))
        self.assertEqual(produced.read_bytes(), before)
        self.assertFalse(any(path.name.startswith('.short-video-')
                             for path in (self.workspace / 'outputs').rglob('*')))

    def test_sources_and_prior_delivery_are_never_modified(self):
        self.narration()
        for case in self.source['cases']:
            self.compose(case['request'])
        for entry in self.source['sources']:
            self.assertEqual(sha(self.workspace / entry['path']), entry['sha256'], entry['path'])
        for entry in self.source['priorProducers'].values():
            self.assertEqual(sha(Path(entry['archivePath'])), entry['sha256'])

    def test_registered_replacement_executes_and_removal_never_falls_back(self):
        import content_short_video
        real = content_short_video.execute
        module = ModuleType('easel_test_short_video')
        calls = []

        def adapter(paths, request):
            calls.append(request.copy())
            return real(paths, request)

        module.execute = adapter
        sys.modules[module.__name__] = module
        descriptor = {**media_backends.BACKENDS['easel-short-video'],
                      'module': module.__name__, 'label': 'isolated registered replacement'}
        media_backends.BACKENDS['easel-test-short-video'] = descriptor
        paths = ContentPaths(self.workspace)
        request = {'operation': 'shortvideo.run', 'mode': 'assemble', 'size': '320x240',
                   'shots': [{'imagePath': 'inputs/01-red.png', 'duration': 0.8}],
                   'outputPath': 'outputs/replacement/final.mp4'}
        try:
            media_backends.configure(paths, {'operation': 'media.bind',
                                             'capability': 'shortvideo.run',
                                             'backend': 'easel-test-short-video'})
            value = media_backends.execute(paths, request)
            self.assertEqual(value['backend']['id'], 'easel-test-short-video')
            self.assertEqual(value['backend']['capability'], 'shortvideo.run')
            self.assertEqual(len(calls), 1)

            def failed(*args):
                raise ValueError('isolated selected backend failure')

            module.execute = failed
            with self.assertRaisesRegex(ValueError, 'selected backend failure'):
                media_backends.execute(paths, request)
            media_backends.BACKENDS.pop('easel-test-short-video')
            with self.assertRaises(ValueError):
                media_backends.execute(paths, request)
            media_backends.configure(paths, {'operation': 'media.unbind',
                                             'capability': 'shortvideo.run'})
            self.assertEqual(media_backends.execute(
                paths, {**request, 'outputPath': 'outputs/replacement/restored.mp4'}
            )['backend']['id'], 'easel-short-video')
        finally:
            media_backends.BACKENDS.pop('easel-test-short-video', None)
            sys.modules.pop(module.__name__, None)


if __name__ == '__main__':
    unittest.main()
