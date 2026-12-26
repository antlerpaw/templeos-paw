#!/bin/sh
# Build snake.wasm from snake.c. Freestanding: no libc, no imports.
# Requires clang with the wasm32 target and wasm-ld (both verified
# present on the build machine; see README.md).
set -eu
cd "$(dirname "$0")"

EXPORTS="init step set_dir set_paused toggle_pause get_score get_length \
get_state_ptr get_width get_height is_game_over is_paused get_tick \
debug_set_apple debug_set_sata debug_set_tick"

EXPORT_FLAGS=""
for name in $EXPORTS; do
  EXPORT_FLAGS="$EXPORT_FLAGS -Wl,--export=$name"
done

# shellcheck disable=SC2086
clang --target=wasm32 -nostdlib -fno-builtin -O2 -Wall -Wextra \
  -Wl,--no-entry -Wl,--export-memory $EXPORT_FLAGS \
  -o snake.wasm snake.c

ls -l snake.wasm
