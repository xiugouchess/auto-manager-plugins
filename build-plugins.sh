#!/usr/bin/env bash
set -euo pipefail

exec node ./scripts/build-plugins.mjs "$@"
