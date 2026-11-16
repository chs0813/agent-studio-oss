"""Decode real frames, audio and subtitle streams independently of the composer's own report."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np


def tools():
    ffmpeg = os.environ.get('ORCA_EASEL_VIDEO_FFMPEG') or shutil.which('ffmpeg')
    ffprobe = os.environ.get('ORCA_EASEL_VIDEO_FFPROBE') or shutil.which('ffprobe')
    assert ffmpeg and ffprobe, 'the verifier needs a real ffmpeg and ffprobe'
    return ffmpeg, ffprobe


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def streams(path, ffprobe):
    return json.loads(subprocess.check_output(
        [ffprobe, '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)]))


def frames(path, ffmpeg, width=32, height=24):
    raw = subprocess.check_output(
        [ffmpeg, '-v', 'error', '-i', str(path), '-vf', 'scale=%d:%d' % (width, height),
         '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stderr=subprocess.DEVNULL)
    return np.frombuffer(raw, np.uint8).reshape(-1, height, width, 3).astype(float)


def audio(path, ffmpeg):
    raw = subprocess.check_output(
        [ffmpeg, '-v', 'error', '-i', str(path), '-map', '0:a:0', '-f', 'f32le', '-ac', '1',
         '-ar', '44100', '-'], stderr=subprocess.DEVNULL)
    return np.frombuffer(raw, np.float32)


def tone(signal, frequency=220.0, rate=44100):
    if not len(signal):
        return 0.0
    count = min(len(signal), rate * 4)
    axis = np.arange(count) / rate
    return float(abs(np.dot(signal[:count], np.exp(-2j * np.pi * frequency * axis))) / count)


def cues(path, ffmpeg):
    raw = subprocess.check_output([ffmpeg, '-v', 'error', '-i', str(path), '-map', '0:s:0',
                                   '-f', 'srt', '-'], stderr=subprocess.DEVNULL).decode('utf-8')
    text = []
    for block in [b for b in raw.replace('\r', '').split('\n\n') if b.strip()]:
        rows = [row for row in block.split('\n') if row.strip()]
        position = next((index for index, row in enumerate(rows) if '-->' in row), None)
        if position is not None:
            text.append(' '.join(row.strip() for row in rows[position + 1:]))
    return text


def source_cue_text(path):
    text = []
    for block in [b for b in path.read_text(encoding='utf-8').replace('\r', '').split('\n\n')
                  if b.strip()]:
        rows = [row for row in block.split('\n') if row.strip()]
        position = next((index for index, row in enumerate(rows) if '-->' in row), None)
        if position is not None:
            text.append(' '.join(row.strip() for row in rows[position + 1:]))
    return text


def verify(workspace, output=None):
    ffmpeg, ffprobe = tools()
    source = json.loads((workspace / 'short-video-source.json').read_text())
    recorded = json.loads((workspace / 'short-video-results.json').read_text())
    rows = recorded['results']
    assert len(rows) == len(source['cases']), 'every declared case must have a result'
    narration = recorded['narration']
    narration_path = workspace / narration['path']
    assert sha(narration_path) == narration['sha256']
    cues_path = workspace / narration['cuesPath']
    assert sha(cues_path) == narration['cuesSha256']
    assert narration['origin'] in {'live-edge-tts', 'archived-verified-tts'}
    narration_seconds = float(streams(narration_path, ffprobe)['format']['duration'])
    narration_text = source_cue_text(cues_path)
    assert narration_text, 'the narration cues must not be empty'
    checks = []
    decoded = {}
    audio_metrics = {}
    for case in source['cases']:
        key = case['key']
        request = case['request']
        value = next(row['value'] for row in rows if row['key'] == key)
        path = workspace / request['outputPath']
        artifact = value['artifacts'][0]
        assert path.is_file() and artifact['path'] == request['outputPath']
        assert artifact['sha256'] == 'sha256:' + sha(path)
        assert artifact['bytes'] == path.stat().st_size and artifact['mediaType'] == 'video/mp4'
        assert value['backend']['id'] == 'easel-short-video'
        assert value['backend']['capability'] == 'shortvideo.run'
        for name, recorded_hash in value['backend']['sourceHashes'].items():
            candidate = (Path(__file__).resolve().parents[2]
                         / 'resources/plugins/launch/agent-studio.easel/modules/vendor' / name)
            assert candidate.is_file() and sha(candidate) == recorded_hash, name
        for tool in value['runtimeTools'].values():
            assert sha(Path(tool['path'])) == tool['sha256']
        info = streams(path, ffprobe)
        video = next(stream for stream in info['streams'] if stream['codec_type'] == 'video')
        width, height = (int(part) for part in request['size'].split('x'))
        assert (video['width'], video['height']) == (width, height), key
        shots = request['shots']
        explicit = [shot['duration'] for shot in shots if 'duration' in shot]
        if request.get('narrationPath') and len(explicit) < len(shots):
            per = max(1.0, narration_seconds / len(shots))
            expected = sum(shot.get('duration', per) for shot in shots)
        else:
            expected = sum(shot.get('duration', 3.0) for shot in shots)
        actual = float(info['format']['duration'])
        assert abs(actual - expected) < 0.2, (key, actual, expected)
        assert abs(value['expectedDurationSeconds'] - expected) < 0.01, key
        decoded[key] = frames(path, ffmpeg)
        assert abs(len(decoded[key]) - round(expected * 30)) <= 1, (key, len(decoded[key]), expected)
        has_audio = any(stream['codec_type'] == 'audio' for stream in info['streams'])
        wants_audio = bool(request.get('narrationPath') or request.get('bgmPath')) or any(
            shot.get('audioMode') == 'native' for shot in shots)
        assert has_audio == wants_audio, (key, has_audio, wants_audio)
        metric = {'key': key, 'frames': len(decoded[key]), 'expectedDuration': expected,
                  'duration': actual}
        if has_audio:
            signal = audio(path, ffmpeg)
            assert np.max(np.abs(signal)) > 0.01, (key, float(np.max(np.abs(signal))))
            metric['peak'] = float(np.max(np.abs(signal)))
            metric['tone220'] = tone(signal)
            audio_metrics[key] = metric['tone220']
        subtitle_streams = [stream for stream in info['streams'] if stream['codec_type'] == 'subtitle']
        if value['subtitleDelivery'] == 'track':
            assert subtitle_streams and subtitle_streams[0]['codec_name'] == 'mov_text', key
            assert value['subtitleBurnIn'] is False
            assert cues(path, ffmpeg) == narration_text, (key, cues(path, ffmpeg))
            metric['subtitleCues'] = len(narration_text)
        else:
            assert not subtitle_streams, key
        checks.append(metric)
    # Compare frames inside one shot: the first shot is at least 30 frames in both fixtures.
    static = decoded['explicit-durations-static']
    static_change = float(np.abs(static[0] - static[10]).mean())
    assert static_change < 1.0, static_change
    kenburns = decoded['kenburns-bgm-only']
    kenburns_change = float(np.abs(kenburns[2] - kenburns[20]).mean())
    assert kenburns_change > 1.0, kenburns_change
    bgm_source = audio(workspace / 'inputs/bgm-tone.wav', ffmpeg)
    bgm_signal = audio(workspace / 'outputs/short-video/kenburns-bgm-only.mp4', ffmpeg)
    expected_bgm = np.resize(bgm_source, len(bgm_signal))
    bgm_correlation = float(np.corrcoef(bgm_signal, expected_bgm)[0, 1])
    assert bgm_correlation > 0.9, bgm_correlation
    assert audio_metrics['narration-and-bgm'] > audio_metrics['narration-only-two-shots'], (
        audio_metrics, 'the declared BGM tone must be audible in the mixed film')
    for entry in source['sources']:
        assert sha(workspace / entry['path']) == entry['sha256'], entry['path']
    for entry in source['priorProducers'].values():
        assert sha(Path(entry['archivePath'])) == entry['sha256']
    assert not any(path.name.startswith('.short-video-')
                   for path in (workspace / 'outputs').rglob('*')), 'no staging left behind'
    result = {'rows': checks, 'narrationOrigin': narration['origin'],
              'narrationDurationSeconds': narration_seconds,
              'bgmCorrelation': bgm_correlation,
              'bgmToneOverNarrationOnly': (audio_metrics['narration-and-bgm']
                                           / max(audio_metrics['narration-only-two-shots'], 1e-9)),
              'staticFrameDifference': static_change, 'kenburnsFrameDifference': kenburns_change,
              'sourcesUnchanged': True, 'naturalBusinessQualityVerified': False}
    if output:
        output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace', required=True, type=Path)
    parser.add_argument('--output', type=Path)
    arguments = parser.parse_args()
    sys.dont_write_bytecode = True
    verify(arguments.workspace, arguments.output)
