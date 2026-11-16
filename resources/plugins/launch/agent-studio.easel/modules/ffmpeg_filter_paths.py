"""Literal path values across FFmpeg option and filter graph parser layers."""

def escaped_path(path):
    # FFmpeg option values and filter graphs each have their own escaping layer.
    first=''.join('\\'+c if c in "\\':" else c for c in str(path))
    return ''.join('\\'+c if c in "\\'[],;" else c for c in first)

