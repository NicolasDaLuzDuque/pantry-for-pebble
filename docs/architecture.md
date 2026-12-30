# Architecture

Pantry for Pebble has three main pieces:

- `src/c/main.c`, `src/c/aisle.h` and `src/c/control.h` implement the watch UI and controls. The watch holds a bounded display window and queues choices in memory.
- `src/pkjs/` implements the Pebble phone companion: transport, validated models, session control, editing and saved-login handling. The companion contacts Nextcloud over HTTPS; the watch does not receive credentials or server IDs.
- `settings.html` is the configuration page bundled in the PBW. It exchanges messages with the companion and does not itself access storage or the network.

## Access and data flow

A setup starts with an anonymous capabilities request. The phone and watch display a comparison code; a fresh watch approval permits the separate sign-in submission. Sign-in authorizes shopping, including adding, returning, eligible Undo and planned-store switching. Shared trips require a further on-watch approval for that trip and connection. Opening, approving, browsing and refreshing do not themselves write to Pantry.

The companion validates the canonical account and trip membership, pins the trip scope and issues short-lived action references to the watch. It keeps active credentials in memory and stores the dedicated login in one companion preference when requested. This is plain text in private preferences, not secure vault storage. A session lasts at most four hours and can end sooner. The companion and watch necessarily see shopping labels. For practical precautions and limits, see [security](../SECURITY.md).

An item edit starts with one session-item POST. A planned-store switch sends a separate named-store POST. A confirmed edit updates the local snapshot. Only an ordinary add can be retried automatically, under the [conditions below](#what-counts-as-a-receipt). A fresh view is not proof of which client made a change. Pantry lacks an atomic expected-store precondition, so a concurrent store change can race an item write.

The setup page uses a bundled, hash-pinned script and style and a restrictive content security policy. The confirmation exchange is not origin attestation or cryptographic proof of a physical press: a malicious companion, host, WebView, log or spoofed UI remains a risk. The app cannot enforce isolation of the Nextcloud account, and the app password may authorize more than this client uses.

## How a trip reaches the watch

The companion checks `/ocs/v2.php/cloud/capabilities` before sending credentials. It reads the canonical account from `/ocs/v2.php/cloud/user` and the current session from `/ocs/v2.php/apps/pantry/api/shopping/sessions/current`. The session's `userId` identifies the starter, not necessarily the person holding the watch. Both the starter and the signed-in shopper must be members.

The companion checks identity and session again after reading the trip. It pins the trip, owner, caller, house, lists, route and mode. The session checks must agree on the current stop and shoppers for an editable snapshot. These separate reads can't guarantee that nothing changed in between.

- `/items` supplies the remaining rows at this stop. `/review` supplies cart contents by store and the unchecked count across the trip. The shopping list counts the remaining products at the active store. **Store clear** means items remain elsewhere.
- The phone sends up to eight rows per window. A row `Ref` identifies an item in that view, not a server ID or permission to edit. Local cursor moves stay on the watch. Crossing the window boundary requests another window using the current row as an anchor. The list and cart keep separate selections. Holding Select requests read-only details from the phone's in-memory snapshot, without a server request.
- An edit must match the current view's `Action`, the chosen row and a new sequence number. New windows, refreshes and edits rotate the action. Store or membership changes invalidate prior choices and Undo. The watch holds at most three pending picks in RAM and sends one at a time.

## What counts as a receipt

Under `houses/{houseId}/shopping/sessions/{sessionId}`, an item edit posts to `items/{itemId}/check` or `items/{itemId}/uncheck`. The phone requires the expected URL, HTTP 200, a successful OCS response and `data.success === true` before crediting the edit. A shared return uses a second confirmation tied to that same row. Cancelling it sends no write.

A switch posts the selected `storeId` to `advance`. The returned session must match the approved trip and destination. The phone then fetches a new snapshot before offering another edit. It never treats the switch response itself as a cart.

If an ordinary add gets HTTP 408, 502, 503 or 504 from the configured endpoint, the phone may repeat the same request up to twice while the operation is still live. The attempts share an eight-second budget. A gateway error can arrive after the server applied a change, so the app cannot guarantee exactly one write. A timeout without an HTTP response, a Bluetooth disconnect or a restart never triggers a resend. Returns, Undo and store switches are never retried automatically.

An uncertain write allows one read-only recovery pass of up to 18 seconds. On **Add not confirmed**, a deliberate retry revalidates the trip and item before sending at most one new add. **Back** refreshes without writing. A recovery notice cannot produce a success vibration or grant Undo. Neither a refresh nor a recovery extends the four-hour access window.

For the exact message fields and upgrade behaviour, see the [protocol notes shipped with v0.11.0](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/blob/v0.11.0/README.md#security-and-protocol).

## Further reading

- [Compatibility and evidence limits](compatibility.md)
- [Building](building.md) and [testing](testing.md)
- [Troubleshooting](troubleshooting.md)
