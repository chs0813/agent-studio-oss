#!/bin/sh
set -eu
studio_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec node "$studio_root/config/scripts/agent-studio-deferred-install.mjs" "$@"
