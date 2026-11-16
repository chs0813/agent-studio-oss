"""Original dynamic strip and active-speaker stack; only validated numeric geometry enters filters."""
DISPLAY = 'scale=trunc(iw*sar/2)*2:ih,setsar=1'


def right_enable(segments, offset):
    t = f't-{offset:g}'
    terms = []
    for index, segment in enumerate(segments):
        if segment['speaker'] == 'right':
            start = f"gte({t},{segment['start']:g})"
            terms.append(start if index == len(segments) - 1 else
                         start + f"*lt({t},{segment['end']:g})")
    return '+'.join(terms) or '0'


def layout_filter(layout, info, offset, expression=None, segments=None, captions=False):
    root = f'[0:v:0]{DISPLAY},setpts=PTS-STARTPTS+{offset:g}/TB'
    w, h = info['outputWidth'], info['outputHeight']
    if layout == 'split':
        graph = root + ',split=2[a0][a1];'
        for index, side in enumerate(['left', 'right']):
            box = info[side + 'Tile']
            graph += (f"[a{index}]crop={box['width']}:{box['height']}:{box['x']}:{box['y']},"
                      f'scale={w}:{h//2}:flags=lanczos,setsar=1,split=2[{side}0][{side}1];')
        enable = right_enable(segments, offset)
        graph += ('[left0][right0]vstack[layoutL];[right1][left1]vstack[layoutR];'
                  f"[layoutL][layoutR]overlay=0:0:enable='{enable}'[framed]")
    else:
        x = str(info['cropX']) if layout == 'center' else expression.strip().replace('t\\,', f'(t-{offset:g})\\,')
        graph = root + (f",crop={info['cropWidth']}:{info['cropHeight']}:x='{x}':y={info['cropY']},"
                        f'scale={w}:{h}:flags=lanczos,setsar=1[framed]')
    return graph + (';[framed]subtitles=captions.ass:fontsdir=fonts[v]' if captions else
                    ';[framed]null[v]')


def motion_filter(info):
    graph = '[0:v:0]' + DISPLAY + ',setpts=PTS-STARTPTS,fps=30,split=3[left][right][scenes];'
    for side in ['left', 'right']:
        roi = info[side + 'Mouth']
        graph += (f"[{side}]format=gray,crop={roi['width']}:{roi['height']}:{roi['x']}:{roi['y']},"
                  'tblend=all_mode=difference,setpts=PTS-STARTPTS,signalstats,'
                  f'metadata=mode=print:key=lavfi.signalstats.YAVG:file=motion-{side}.txt[{side}out];')
    return graph + "[scenes]select='gt(scene,0.3)',metadata=mode=print:file=scene-cuts.txt[sceneout]"
