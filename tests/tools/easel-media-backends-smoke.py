"""Swap registered implementations using the same public operation and real exported files."""
import json
from pathlib import Path
import runpy
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

sys.dont_write_bytecode=True
PROJECT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(PROJECT/'resources/plugins/launch/agent-studio.easel/modules'))
import content_bridge
FIXTURES=runpy.run_path(str(Path(__file__).with_name('easel-audio-mix-fixtures.py')))


class MediaBackendsSmoke(unittest.TestCase):
    def test_registered_replacement_and_revert_with_real_exports(self):
        with tempfile.TemporaryDirectory(prefix='easel-media-backends-') as temporary:
            workspace=Path(temporary);FIXTURES['fixtures'](workspace)
            listed=content_bridge.execute(workspace,{'operation':'media.backends'})['value']
            self.assertEqual(listed['bindings']['audio.mix'],'easel-audio-mix')
            import media_backends
            import content_audio_mix
            alternate=types.ModuleType('easel_test_mix_adapter')
            called=Mock(side_effect=content_audio_mix.execute)
            alternate.execute=called
            with patch.dict(sys.modules,{'easel_test_mix_adapter':alternate}), patch.dict(media_backends.BACKENDS,{'test-mix':{
                    'capability':'audio.mix','label':'Isolated contract test adapter',
                    'module':'easel_test_mix_adapter','entry':'execute','sources':['shared/scripts/audio_mix.py','shared/scripts/audio_ops.py']}}):
                content_bridge.execute(workspace,{'operation':'media.bind','capability':'audio.mix','backend':'test-mix'})
                value=content_bridge.execute(workspace,{'operation':'audio.mix','voicePath':'inputs/voice.wav',
                        'bgmPath':'inputs/bgm.wav','outputPath':'outputs/swapped.wav'})['value']
                called.assert_called_once()
                self.assertEqual(value['backend']['id'],'test-mix');self.assertTrue(value['ducking'])
                self.assertTrue((workspace/'outputs/swapped.wav').is_file())
                persisted=json.loads((workspace/'.easel-studio/media-bindings.json').read_text())
                self.assertEqual(persisted['audio.mix'],'test-mix')
            with self.assertRaisesRegex(ValueError,'not installed'):
                content_bridge.execute(workspace,{'operation':'audio.mix','voicePath':'inputs/voice.wav'})
            content_bridge.execute(workspace,{'operation':'media.unbind','capability':'audio.mix'})
            value=content_bridge.execute(workspace,{'operation':'audio.mix','voicePath':'inputs/voice.wav',
                    'bgmPath':'inputs/bgm.wav','outputPath':'outputs/default.wav'})['value']
            self.assertEqual(value['backend']['id'],'easel-audio-mix');self.assertTrue(value['ducking'])
            called.assert_called_once()
            checker=runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-mix-outputs.py')))
            swapped=checker['decode'](workspace/'outputs/swapped.wav')
            default=checker['decode'](workspace/'outputs/default.wav')
            amplitude=checker['amplitude']
            self.assertLess(amplitude(swapped,880,1.3,1.7)/amplitude(swapped,880,.3,.7),.4)
            self.assertLess(amplitude(default,880,1.3,1.7)/amplitude(default,880,.3,.7),.4)
            self.assertAlmostEqual(len(swapped)/8000,6,places=2)
            self.assertAlmostEqual(len(default)/8000,6,places=2)
            for hz,start,end in [(440,1.3,1.7),(880,.3,.7),(880,4.3,4.7)]:
                self.assertAlmostEqual(amplitude(swapped,hz,start,end),amplitude(default,hz,start,end),places=3)
            for request in [{'operation':'media.bind','capability':'audio.mix','backend':'missing'},
                            {'operation':'media.bind','capability':'audio.mix','backend':'easel-audio-ops'},
                            {'operation':'media.bind','capability':'audio.generate','backend':'easel-audio-mix'}]:
                with self.assertRaises(ValueError):content_bridge.execute(workspace,request)


if __name__=='__main__':unittest.main()
