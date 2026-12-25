#!/bin/sh
# What oxlint runs for type-aware rules (OXLINT_TSGOLINT_PATH in package.json's lint scripts): tsrs, allowed to
# run Reylo, which types the .sql imports. Oxlint has no option of its own that passes the flag on.
exec "$(dirname "$0")/../../node_modules/.bin/tsrs-lint" "$@" --runExternalCode
