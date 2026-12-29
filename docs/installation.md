# Installation and sign-in

Pantry for Pebble lets you shop an open Nextcloud Pantry trip from your watch. Checkout and trip management stay on your phone.

## What you need

- A Pebble Time 2 (Emery), paired with the official Pebble app on Android.
- Nextcloud Pantry **0.39.0 or later**, reachable over HTTPS, and an open trip that your account has started or joined.
- A separate Nextcloud account with access to your Pantry trip but no unrelated private data. In that account's **Personal settings → Security**, create a dedicated app password for Pantry for Pebble. Keep it handy for setup. You can revoke it later without changing your account password.

The app saves the password as a readable string in the companion app's private phone preferences, **not in a vault**. Do not use a personal account, main password, or a token used elsewhere. Do not put credentials in screenshots, URLs or logs or send them to an assistant. See [security](../SECURITY.md) and [compatibility](compatibility.md) for limitations.

## Install

- **Pebble Appstore:** open [Pantry for Pebble](https://apps.repebble.com/004635ce6f5547328b8df31c) on your phone and install it on your watch.
- **GitHub:** under **Assets** on the [latest release](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/releases/latest), download the `.pbw` file on your phone and open it with the Pebble app.

When updating, use the same installation method if possible. Accepting **Replace** when switching from the store to a downloaded file can clear your saved sign-in. Only install updates you trust: they can read your saved login.

## Connect

1. Start or join a trip in Nextcloud Pantry on your phone. Open Pantry on the watch, then open its settings in the Pebble app.
2. Enter the full HTTPS installation address, including any path prefix, with no trailing slash; for example, `https://cloud.example.org/nextcloud`. Tap **Check address**. The address must use a lowercase DNS hostname; IP literals, explicit ports, escaped paths, query strings and fragments are not accepted. The two-minute setup window starts at this tap.
3. Check the full address on the phone and compare the eight-character code on both devices. The watch must show **Cart access** and **Add, return and undo**. If the details match and you agree, press **Select** on the watch, then tap **I approved on my watch** on the phone. Otherwise cancel and start again.
4. Enter the limited account's username and dedicated app password, then tap **Sign in and save**. This authorizes shopping actions on current and future eligible trips and saves the login; it is not just permission to view. The app verifies the account and open trip and reads back the saved record. A shared trip requires an additional choice on the watch. Wait for **Select to add** before shopping.

Opening settings or approving alone does not change the trip. A failed setup is not saved later; if there is no live trip, open or join one and retry. A saved login is checked against the account and trip each time you open the app. See [troubleshooting](troubleshooting.md) if a result is uncertain.

## Disconnect or remove access

**Disconnect** ends active access but keeps the saved login. To stop automatic access, choose **Forget saved sign-in → Forget and disconnect** in phone settings. Forget cannot retract a request already sent, remove backups, or revoke the password. Revoke the dedicated app password in **Nextcloud → Settings → Security** when it is no longer needed or if you are unsure. Uninstalling is not a reliable substitute for Forget; secure deletion from the phone and backups is not guaranteed.

To change accounts, forget the saved record first; setup does not overwrite it. See the [user guide](user-guide.md) for shopping controls.
