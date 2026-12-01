#!/bin/sh
# Native messaging host for Chrome / Chromium / Brave / Edge / Vivaldi / Opera.
# Runs host.mjs with TurboGet's own Electron binary in Node mode, so Node.js is not needed.
HERE=$(dirname "$(readlink -f "$0")")
export ELECTRON_RUN_AS_NODE=1
exec "$HERE/../turboget-bin" "$HERE/host.mjs" "$@"
