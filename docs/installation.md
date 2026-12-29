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
2. Enter the full HTTPS installation address, including any path prefix, with no trailing slash; for example, `https://cloud.example.org/nextcloud`. Tap **Check address** to start the two-minute setup window. If the app rejects your address, check the [address requirements](#address-requirements).
3. Check the full address on the phone and compare the eight-character code on both devices. The watch must show **Cart access** and **Add, return and undo**. If the details match and you agree, press **Select** on the watch, then tap **I approved on my watch** on the phone. Otherwise cancel and start again.
4. Enter the limited account's username and dedicated app password, then tap **Sign in and save**. This saves the login and allows cart changes and store switching on current and future eligible trips. A shared trip requires an additional choice on the watch. If items remain at this store, wait for **Select to add** before picking one.

Opening settings or approving alone does not change the trip. If the app reports **No live trip**, open or join one and retry. If confirmation is missing, use **Check session** before trying again. The phone may have saved the login even if the connection expired or the reply never arrived. See [troubleshooting](troubleshooting.md).

## Address requirements

Use a lowercase DNS name with at least one dot. The app rejects IP addresses, names ending in `.local`, `.internal`, `.localhost` or `.home.arpa`, explicit ports, embedded credentials, query strings and fragments. Each path segment must contain 1–64 letters (`A–Z` or `a–z`), digits, underscores or hyphens. The complete address can be at most 384 characters long.

## Disconnect or remove access

**Disconnect** ends active access but keeps the saved login. To stop automatic access, choose **Forget saved sign-in → Forget and disconnect** in phone settings. Forget cannot retract a request already sent, remove backups, or revoke the password. Revoke the dedicated app password in **Nextcloud → Settings → Security** when it is no longer needed or if you are unsure. Uninstalling is not a reliable substitute for Forget; secure deletion from the phone and backups is not guaranteed.

To change accounts, forget the saved record first; setup does not overwrite it. See the [user guide](user-guide.md) for shopping controls.
