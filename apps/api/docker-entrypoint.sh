#!/bin/sh
set -e
# Own the upload volume (older volumes were created by root), then drop privileges: the app never runs as root.
chown -R node:node /app/uploads 2>/dev/null || true
exec su-exec node "$@"
