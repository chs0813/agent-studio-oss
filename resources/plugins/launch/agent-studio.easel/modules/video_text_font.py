"""Use the execution-host font supplier without changing explicit workspace paths."""
import media_fonts
from pathlib import Path
from content_paths import digest
from ffmpeg_filter_paths import escaped_path


def bind_font(original, assets):
    namespace = original['cmd_text'].__globals__

    def select(explicit=None):
        # The original final fallback is Latin-only; it cannot render Chinese captions.
        candidates = [path for path in namespace['_FONT_CANDIDATES']
                      if not path.endswith('/DejaVuSans.ttf')]
        path = media_fonts.resolve_font(candidates, explicit)
        assets.append({'path': path, 'sha256': digest(Path(path))})
        return path

    namespace['_find_font'] = select


def literal_font(args, assets):
    if not assets or '-vf' not in args:
        return
    font = assets[-1]['path']
    index = args.index('-vf') + 1
    original = "drawtext=fontfile='" + font + "':"
    if original not in args[index]:
        raise ValueError('Original text filter does not match the selected font')
    args[index] = args[index].replace(original, 'drawtext=fontfile=' + escaped_path(font) + ':', 1)
