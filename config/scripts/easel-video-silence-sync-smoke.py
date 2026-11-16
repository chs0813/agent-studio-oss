"""Repeated cuts preserve A/V correspondence, rather than compressing two independent frame grids."""
from pathlib import Path
import sys
import os
import json
import hashlib
import subprocess
import tempfile
import unittest
from types import SimpleNamespace
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules'))
from video_silence_filters import synchronized_graph
from video_runtime import bind

class SilenceGraphBoundary(unittest.TestCase):
    def test_original_keep_intervals_share_video_audio_segment_concatenation(self):
        expr='between(t,0.000,0.485)+between(t,1.087,1.622)'
        original=f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='{expr}',asetpts=N/SR/TB[a]"
        graph=synchronized_graph(original)
        self.assertIn('trim=start=0.000:end=0.485,setpts=PTS-0.000/TB',graph)
        self.assertIn('atrim=start=0.000:end=0.485,asetpts=PTS-0.000/TB',graph)
        self.assertIn('setpts=PTS-1.087/TB',graph)
        self.assertIn('[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]',graph)
        self.assertNotIn('select',graph)
        self.assertNotIn('N/SR',graph)
    def test_unknown_filter_shape_or_mismatched_keep_ranges_cannot_be_rewritten(self):
        for value in ['color=red', "[0:v]select='between(t,0.000,1.000)',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='between(t,0.000,2.000)',asetpts=N/SR/TB[a]"]:
            with self.assertRaises(ValueError):synchronized_graph(value)
    def test_timing_is_valid_and_ordered(self):
        for expr in ['between(t,1.000,0.000)','between(t,2.000,3.000)+between(t,0.000,1.000)','between(t,0.000,1.000);movie=outside.mp4']:
            value=f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='{expr}',asetpts=N/SR/TB[a]"
            with self.assertRaises(ValueError):synchronized_graph(value)
    def test_large_original_pad_preserves_interval_union_without_duplicating_media(self):
        expr='between(t,0.000,2.000)+between(t,1.000,3.000)'
        value=f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='{expr}',asetpts=N/SR/TB[a]"
        graph=synchronized_graph(value)
        self.assertIn('trim=start=0.000:end=3.000',graph)
        self.assertIn('concat=n=1:v=1:a=1',graph)
    def test_both_aliases_use_host_filter_file_support_and_keep_the_encoder_time_grid(self):
        expr='between(t,0.000,0.485)'
        graph=f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='{expr}',asetpts=N/SR/TB[a]"
        for mode in ['silence-cut','mute-cut']:
            for help_text,expected in [('-filter_complex <graph>\n-fps_mode <mode>', '-/filter_complex'),
                                       ('-filter_complex_script <filename>', '-filter_complex_script')]:
                with self.subTest(mode=mode,expected=expected), tempfile.TemporaryDirectory() as directory:
                    namespace={}
                    exec('def cmd_cut(): pass',namespace)
                    calls=[]
                    original={'cmd_cut':namespace['cmd_cut'],'_run':lambda args: calls.append(args),
                        '_run_quiet':lambda args: SimpleNamespace(returncode=0,stdout=help_text)}
                    commands=[]
                    bind(original,{'ffmpeg':{'path':'/selected/ffmpeg'}},commands,mode)
                    namespace['_run'](['ffmpeg','-i','input.mp4','-filter_complex',graph,str(Path(directory)/'out.mp4')])
                    self.assertEqual(calls[0][0],'/selected/ffmpeg')
                    self.assertIn(expected,calls[0])
                    script=Path(calls[0][calls[0].index(expected)+1])
                    self.assertIn('concat=n=1:v=1:a=1',script.read_text())
                    self.assertIn('1:1000000',calls[0])
                    self.assertIn('-fps_mode:v' if '-fps_mode' in help_text else '-vsync',calls[0])
                    self.assertEqual(commands[0],['/selected/ffmpeg','-h','full'])
    @unittest.skipUnless(os.environ.get('EASEL_SILENCE_SYNC_CASE_DIR'), 'Provide completed real pulse case')
    def test_saved_actual_pulses_use_frame_pts_and_preserve_one_frame_correspondence(self):
        import numpy as np
        root=Path(os.environ['EASEL_SILENCE_SYNC_CASE_DIR'])
        baseline=json.loads((root/'qa/baseline-stdout.json').read_text())['value']
        def pulses(path,tools):
            ff,fp=tools['ffmpeg']['path'],tools['ffprobe']['path']
            timestamps=json.loads(subprocess.check_output([fp,'-v','error','-select_streams','v:0',
                '-show_frames','-show_entries','frame=best_effort_timestamp_time','-of','json',str(path)]))['frames']
            pixels=np.frombuffer(subprocess.check_output([ff,'-v','error','-i',str(path),'-map','0:v:0',
                '-vf','scale=1:1,format=gray','-fps_mode','passthrough','-f','rawvideo','-']),dtype=np.uint8)
            self.assertEqual(len(timestamps),len(pixels))
            white=pixels>100
            video=[float(timestamps[i]['best_effort_timestamp_time']) for i in np.flatnonzero(white&~np.r_[False,white[:-1]])]
            pcm=np.frombuffer(subprocess.check_output([ff,'-v','error','-i',str(path),'-map','0:a:0',
                '-ac','1','-ar','48000','-f','f32le','-']),dtype='<f4')
            rms=np.sqrt(np.mean(pcm[:len(pcm)//48*48].reshape(-1,48)**2,axis=1));sound=rms>.1
            audio=[i*.001 for i in np.flatnonzero(sound&~np.r_[False,sound[:-1]])]
            self.assertEqual(len(video),16);self.assertEqual(len(audio),16)
            return max(abs(v-a) for v,a in zip(video,audio))
        old=pulses(root/'outputs/silence/baseline.mp4',baseline['runtimeTools'])
        for mode in ['silence-cut','mute-cut']:
            value=json.loads((root/'qa'/f'{mode}-fixed-stdout.json').read_text())['value']
            artifact=value['artifacts'][0];file=root/artifact['path']
            self.assertEqual(file.stat().st_size,artifact['bytes'])
            self.assertEqual('sha256:'+hashlib.sha256(file.read_bytes()).hexdigest(),artifact['sha256'])
            self.assertEqual(value['inputSha256'],baseline['inputSha256'])
            for tool in value['runtimeTools'].values():
                self.assertEqual(hashlib.sha256(Path(tool['path']).read_bytes()).hexdigest(),tool['sha256'])
            delta=pulses(file,value['runtimeTools'])
            self.assertLessEqual(delta,1/30+.003)
            self.assertLess(delta,old)
if __name__=='__main__':unittest.main()
