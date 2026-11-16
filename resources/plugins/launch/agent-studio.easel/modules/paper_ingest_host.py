"""Reuse the original CLI with the existing host environment and explicit cloud selection."""
import argparse
import importlib.util
import os
from pathlib import Path
import sys

SCRIPT = Path(__file__).parent / 'vendor/skills/paper-explainer/scripts/paper_ingest.py'


def configured_ingest(cloud_parser=False):
    if cloud_parser and not os.environ.get('MINERU_API_TOKEN'):
        raise ValueError('Use the existing configured MinerU service before selecting cloud parsing')
    if not cloud_parser:
        os.environ['MINERU_API_TOKEN'] = ''
    spec = importlib.util.spec_from_file_location('easel_original_paper_ingest', SCRIPT)
    original = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(original)
    # The host owns selected service configuration; do not discover a second .env owner.
    original._load_env = lambda: None
    return original


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--cloud-parser', action='store_true')
    selection, arguments = parser.parse_known_args()
    try:
        original = configured_ingest(selection.cloud_parser)
    except ValueError as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        return 2
    sys.argv[1:] = arguments
    return original.main()


if __name__ == '__main__':
    raise SystemExit(main())
