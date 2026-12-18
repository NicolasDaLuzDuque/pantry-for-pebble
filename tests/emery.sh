#!/bin/sh
# Emulator only; updates the previous Pantry app on Emery (same UUID).
set -eu
python3 tests/package.py
pbw="$PWD/build/$(basename "$PWD").pbw"
sha256sum "$pbw"
pebble install --emulator emery "$pbw"
mkdir -p build/smoke
snap() { sleep "${2:-0.55}"; pebble screenshot --emulator emery --no-open "$PWD/build/smoke/$1.png"; }
click() { pebble emu-button --emulator emery --duration "${2:-100}" click "$1"; }
pair() { pebble emu-button --emulator emery --duration 70 --repeat 2 --interval 95 click select; }
triple() { pebble emu-button --emulator emery --duration 70 --repeat 3 --interval 630 click select; }
match() { cmp "build/smoke/$1.png" "build/smoke/$2.png"; }
snap setup 3
click back
snap start-menu
click select
snap pears 1
click down
snap limes
click down
snap avocado
click down
snap bread
click up
sleep 0.6
click up
sleep 0.6
click up
snap returned
match pears returned
click select
snap got 0.25
snap checked 3
click back
snap undo-menu
click select
snap undone 1
match pears undone
pair
snap pair 3
match checked pair
click back
click down
click down
click select
snap refreshed 1
match checked refreshed
click back
click down
click select
snap cart 1
click down
snap collected
click back
click select
snap cart-undo 1
match pears cart-undo
click select
sleep 1
click select 850
snap long-undo 1
match pears long-undo
# Three deliberate 70 ms presses with 630 ms gaps: Bakery, 4/6 here.
triple
snap burst-confirm 0.25
snap bakery 3
click back
snap undo-avocado
click select
snap restored-avocado 1
click select
snap bakery-again 3
match bakery bakery-again
click select
snap milk 3
click select
snap done-confirm 0.25
snap done 3
click back
snap done-menu
click select
snap restored 1
match milk restored
click back
click up
click up
click select
snap cleared
match setup cleared
# Start over. Skip Limes, collect Avocado and return Pears (not Undo).
click back
click select
snap second-demo 1
match pears second-demo
click select
sleep 1
click down
snap skip-limes
click select
snap skipped 3
click back
click down
click select
snap cart-three 1
click down
snap cart-pears
click select
snap return-confirm 0.25
snap cart-two 3
click back
snap still-undo-avocado
click down
click select
snap returned-list 1
# Avocado is still in the cart, not on this list.
if cmp -s build/smoke/pears.png build/smoke/returned-list.png; then exit 1; fi
click back
click select
snap undo-skipped 1
click up
sleep 0.6
click up
snap back-to-start
match pears back-to-start
click back
click up
click up
click select
snap final-setup
match setup final-setup
if cmp -s build/smoke/pears.png build/smoke/checked.png; then exit 1; fi
sha256sum "$pbw"
