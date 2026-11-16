"""Deterministic synthetic source media and complete original audio-editing cases."""
import argparse
import hashlib
import json
import math
import random
import struct
import subprocess
import wave
from pathlib import Path


def fixtures(workspace):
    inputs = workspace/'inputs'
    inputs.mkdir(parents=True, exist_ok=True)
    rng = random.Random(20261006)
    for name, rate, channels, seconds, frequency in [('tone.wav', 48000, 1, 6, 440),
                                                     ('second.wav', 44100, 2, 2, 880)]:
        with wave.open(str(inputs/name), 'wb') as output:
            output.setparams((channels, 2, rate, 0, 'NONE', 'not compressed'))
            values = bytearray()
            for i in range(rate*seconds):
                value = .06*math.sin(2*math.pi*frequency*i/rate)
                value += .015*math.sin(2*math.pi*20*i/rate)+rng.uniform(-.002, .002)
                values.extend(struct.pack('<h', round(value*32767))*channels)
            output.writeframes(values)
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=c=navy:s=160x90:r=12:d=3', '-i', str(inputs/'tone.wav'),
                    '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                    '-c:a', 'aac', str(inputs/'source.mp4')], check=True)
    cases = []
    def add(key, mode, extension='wav', parameters=None, **values):
        request = {'operation':'audio.run', 'mode':mode, 'inputPath':'inputs/tone.wav',
                   'outputPath':f'outputs/audio/{key}.{extension}', 'parameters':parameters or {}}
        request.update(values)
        cases.append({'key':key, 'request':request})
    add('trim-end', 'trim', parameters={'start':'00:00:01', 'end':'00:00:03'})
    add('trim-duration', 'trim', parameters={'start':2, 'duration':1.5})
    add('convert-wav', 'convert', parameters={'sampleRate':44100, 'channels':2})
    for extension in ['mp3','m4a','aac','flac']:
        add('convert-'+extension, 'convert', extension, {'bitrate':'192k'})
    add('normalize', 'normalize')
    add('extract-m4a', 'extract', 'm4a', inputPath='inputs/source.mp4')
    add('extract-copy', 'extract', 'aac', {'copy':True}, inputPath='inputs/source.mp4')
    add('concat', 'concat', inputPath=None, inputPaths=['inputs/tone.wav','inputs/second.wav'])
    cases[-1]['request'].pop('inputPath')
    add('fade', 'fade', parameters={'fadeIn':1, 'fadeOut':1})
    add('speed-fast', 'speed', parameters={'factor':4})
    add('speed-slow', 'speed', parameters={'factor':.25})
    for tier in [1,2,3]:
        add('denoise-'+str(tier), 'denoise', parameters={'tier':tier})
    add('denoise-video', 'denoise', 'mp4', {'tier':2}, inputPath='inputs/source.mp4')
    source = {'disclosure':'Synthetic tones, deterministic noise and a color video; no real recordings or business use.',
              'cases':cases, 'sources':{str(p.relative_to(workspace)):hashlib.sha256(p.read_bytes()).hexdigest()
                                       for p in inputs.iterdir()}}
    (workspace/'audio-source.json').write_text(json.dumps(source,ensure_ascii=False,indent=2)+'\n')
    return source


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace', type=Path, required=True)
    args = parser.parse_args()
    fixtures(args.workspace)
    print('Prepared three synthetic inputs and 18 complete original operation cases')
