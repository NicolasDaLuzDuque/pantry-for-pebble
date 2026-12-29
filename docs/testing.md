# Testing

Run commands from the repository root. Host tests use a C compiler and Node.js; package and bundle checks also need Python 3 and a built PBW. No `npm install` is required for the documented workflow. To build the PBW, first activate your Pebble toolchain and follow [building](building.md).

## Host tests

```sh
scratch=$(mktemp -d "${TMPDIR:-/tmp}/pantry-native.XXXXXX")
cc -std=c11 -Wall -Wextra -Werror tests/watch.c -o "$scratch/watch-test" && "$scratch/watch-test"
cc -std=c11 -Wall -Wextra -Werror -Wno-unused-parameter -Itests tests/aisle.c -o "$scratch/aisle-test" && "$scratch/aisle-test"
node --test tests/*.test.js
```

`tests/watch.c` and `tests/aisle.c` exercise native behavior with host shims. The aisle tests use actual `main.c` callbacks with synthetic timers, dictionaries and draw records. JavaScript tests cover companion, settings and storage flows with synthetic responses and a simulated bridge. They do not measure real phone latency, verify physical font metrics or exercise physical watch buttons.

## Package and bundle

For a new release, check that the expected `versionLabel` in `tests/package.py` matches the intended package version before building. The emulator smoke check uses this assertion too. After building, run:

```sh
python3 tests/package.py
BUNDLE=1 node --test tests/*.test.js
```

The package check inspects the native binary, version, UUID, configuration, permissions, bundled code and settings CSP. The bundle suite exercises the shipped settings and companion flows, including simulated storage and update cases. A simulated update is not a phone update; synthetic server responses are not live-server evidence.

## Emulator smoke check

An emulator operator can run `sh tests/emery.sh` against the built PBW on an offline emulator without saved logins. It checks startup, menu, refresh and exit; inspect the images under `build/smoke/`. Emulator and host tests do not establish Android handoff, retention, authenticated CORS or redirect behavior, or physical haptics. See [compatibility](compatibility.md) for the broader evidence boundaries.
