#!/bin/sh
# Emulator operator only. Use a clean, offline emulator without saved logins.
# Do not install on real hardware. No settings, network, or injected data.
set -eu
python3 tests/package.py
pbw="$PWD/build/$(basename "$PWD").pbw"
sha256sum "$pbw"
pebble install --emulator emery "$pbw"
mkdir -p build/smoke
snap() { sleep "${2:-0.8}"; pebble screenshot --emulator emery --no-open "$PWD/build/smoke/$1.png"; }
click() { pebble emu-button --emulator emery --duration 100 click "$1"; }
snap startup 3
click back
snap refresh-menu
click down
snap disconnect-menu
click down
snap exit-menu
click back
snap back
cmp build/smoke/startup.png build/smoke/back.png
click back
click select
snap refreshed 3
cmp build/smoke/startup.png build/smoke/refreshed.png
click back
click up
snap wrapped
cmp build/smoke/exit-menu.png build/smoke/wrapped.png
click select
snap exited 2
sha256sum "$pbw"
