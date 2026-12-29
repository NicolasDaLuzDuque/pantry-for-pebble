# Compatibility and evidence

## Supported setup

The app targets **Emery / Pebble Time 2** and the official Pebble app on Android. It requires Nextcloud Pantry **0.39.0 or later** over HTTPS. The app checks Pantry's stable `X.Y.Z` version and the `shopping`, `stores` and `categories` capabilities. There is no upper version limit, but passing this check does not guarantee future compatibility; identity, trip scope and action validation still apply.

Pantry 0.38.0 could immediately change checklist items and, depending on the item, inventory or trash when shopping. Starting with 0.39.0, add and return affect the live trip log, with checklist and stock effects deferred until trip finish, including automatic close. The watch does not finish trips. Store switching was checked against Pantry 0.41.0–0.41.2; older servers may refuse a watch switch.

For shared trips across multiple stores, use Pantry **0.41.2** or a compatible version. The minimum version for basic shopping does not guarantee shared store switching.

## What was checked

The upstream API contract was checked against Pantry 0.39.0, 0.40.0, 0.41.0 and 0.41.2 source; shared membership was checked against 0.41.2 source. A shared multi-store watch test showed both shoppers seeing cart additions and exercised store selection and the Store clear shortcut. The maintainer's earlier Android check is evidence for normal use on that setup, not a platform-wide security signoff.

Host and bundle tests use synthetic server responses and simulated bridges. The 0.39.0 sign-in, read, add, return and Undo tests are not live-server or physical-hardware tests. Emulator tests do not establish physical buttons or haptics, and simulated updates do not establish phone update behavior. See [testing](testing.md) for what the checks cover.

## What remains unverified

- iOS support has not been verified.
- Android companion backup and device-transfer behavior, retention across update or reinstall, and caller isolation or credential exposure in bridge diagnostics have not been established.
- Specific on-phone HTTPS failures, including permission denial, TLS, CORS and same- or cross-origin redirects, have not been verified.
- A temporary shopping trip does not restrict the rest of a Nextcloud account. The app cannot verify account isolation or distinguish an app password from a normal password. Verify your own permissions and use a separate limited account.

The watch can lag other shoppers, and multipart reads are not atomic. Pantry offers no atomic expected-store precondition for an item write. Coordinate shared edits and check the phone after uncertain results; see [shopping](user-guide.md) and [troubleshooting](troubleshooting.md).
