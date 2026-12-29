# ![Pantry for Pebble — Your grocery list, on your wrist.](docs/banner.png)

[![Latest release](https://img.shields.io/github/v/release/NicolasDaLuzDuque/pantry-for-pebble)](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/releases/latest) [![Pebble Time 2](https://img.shields.io/badge/Pebble-Time%202-555555)](docs/compatibility.md) [![Licence: GPL-3.0-only](https://img.shields.io/badge/license-GPL--3.0--only-blue)](LICENSE)

Keep your phone in your pocket while you shop. Start or join a shopping trip in [Nextcloud Pantry](https://github.com/chenasraf/nextcloud-pantry) on your phone, then open Pantry on your Pebble Time 2. Scroll through the list by aisle and press **Select** as you put each item in your cart.

<p>
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshots/list.png">
    <img src="docs/screenshots/aisle-scrolling.gif" alt="Browsing the shopping list by aisle" width="200" height="228">
  </picture>
  <img src="docs/screenshots/cart.png" alt="Reviewing the shared cart at Market" width="200" height="228">
  <img src="docs/screenshots/stores.png" alt="Choosing Bakery as the next stop for everyone" width="200" height="228">
</p>

*Time 2 emulator with sample groceries. [See the controls and still screenshots](docs/user-guide.md#shared-trips).*

## Shopping from your watch

- Review the cart, put an item back or undo your last addition.
- Shop together using the same cart. Choose **Back → Refresh** to see what someone else just picked up.
- Switch between planned stores. When a [store is clear](docs/user-guide.md#planned-stores), you can move on without ending the trip. On a shared trip, switching stores changes the active store for everyone.

Finish the trip and check out on your phone.

## Get started

You'll need a Pebble Time 2 paired with the official Pebble app on Android, and a Nextcloud server running Pantry **0.39.0 or later** over HTTPS. For shared trips across several stores, check [compatibility](docs/compatibility.md) first.

> [!IMPORTANT]
> The Pebble app saves your app password in **plain text** in its private storage on the phone. Use a separate account with limited access and a dedicated, revocable app password. Read the [security guide](SECURITY.md) before signing in.

**[Pebble Appstore](https://apps.repebble.com/004635ce6f5547328b8df31c)** · **[Download the latest PBW](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/releases/latest)**

1. [Install Pantry and connect your account](docs/installation.md).
2. [Learn the controls and shop with others](docs/user-guide.md).
3. [Get help with sign-in, missing items or connection problems](docs/troubleshooting.md).

## Contributing

[Report a bug or suggest a feature](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/issues) or see [how to contribute](CONTRIBUTING.md) for the architecture, build and test guides.

## Licence

The original code is licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`).

The Pebble SDK JavaScript module `_pkjs_shared_additions.js` bundled in the watch package (Copyright 2024 Google LLC) is licensed separately under [Apache-2.0](docs/Apache-2.0.txt). Keep this notice and the Apache licence with the package.
