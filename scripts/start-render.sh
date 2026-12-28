#!/bin/sh
set -eu

node dist/src/migrate.js
exec node dist/src/server.js
