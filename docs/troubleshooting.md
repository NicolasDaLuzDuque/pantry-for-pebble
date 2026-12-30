# Troubleshooting

## Connection and setup

- **No live trip:** Start or join one in Pantry on the phone. If you were setting up a new login, repeat **Sign in and save**; the failed attempt will not save itself later.
- **Trip changed:** Reload the new trip. **Network error** or **Timed out:** check phone connectivity and HTTPS, then refresh. Don't override Android security, permission, TLS or CORS failures.
- **No saved login:** The companion returned no record. **Storage unavailable:** the expected stock storage interface could not be used. **Saved login invalid:** the record failed validation. Check the companion and use settings to sign in or Forget as appropriate. **Disconnected** alone is not a storage diagnosis; press Select to open again.
- **Sign-in saved** confirms the submitted record was read back, not that a live connection exists. If the page closed or confirmation timed out, reopen settings and use **Check session**. A new page reports local availability, not whether an earlier request saved it. If unsure, revoke the app password in Nextcloud.
- **Session unknown:** Retry **Check session** with Pantry open on the watch and reopen updated settings if needed. A missing or late reply proves neither sign-in nor sign-out. **Setup in progress:** finish the original setup or wait for expiry; a check cannot approve or take over that setup. **Temporary session** reports local session state, not the current account, server access or shopping permission; disconnect before switching accounts.
- **Connection uncertain** during saved-login handoff or Disconnect means its reply was lost. Check the watch and disconnect before another attempt. A lost Disconnect message is not proof of erasure.

## A change may have happened

A timeout or lost reply does **not** prove a write failed. The watch cannot recall a request already sent. Inspect the cart or active store on the phone, then refresh before making a new deliberate choice. Do not repeat an action just because it timed out.

For some temporary HTTP errors the phone can [retry an add up to twice](architecture.md#what-counts-as-a-receipt). A gateway can report an error even after Pantry received the request. Losing Bluetooth or restarting the app does not cause a resend.

- **Change rejected** restores the row and discards unsent picks; an earlier eligible Undo may remain available. **Queue stopped** means the outcome could not be established: the first change might have happened and later picks were discarded.
- **Checking cart…** is a fresh read, not a resend. **Cart rechecked** is a new view, not a receipt; it cannot establish which client made a change. **Queue cleared** means extra picks were discarded.
- **Add not confirmed:** Check the item, quantity and store against the cart on your phone. Press **Back** to refresh without changing anything. If the item still needs adding, press **Select**. The phone checks the trip and item again before making a single attempt. Neither choice restores queued picks.
- **Undo uncertain:** Check the cart on the phone, then refresh. Do not assume the reversal failed.
- **Store rechecked** shows the currently validated stop, not proof the switch succeeded. If verification fails, **Verify store** asks you to check the phone and refresh. The switch is not retried automatically.
- **Back online** means a read recovered. If reconciliation fails, inspect the phone and refresh when connected. A restarted companion, expired access, denial or changed trip may require sign-in again.

## Older view-only saved login

An older saved login may offer **Update sign-in**. Read the prompt: **Up: allow cart** upgrades its base permission for current and future trips; **Back: view only** leaves it unchanged. Select does not approve. Shared shopping still needs separate watch approval. Reopen Pantry or use **Back → Update sign-in** to reconsider; a ticket older than two minutes requires refresh. During **Checking access…**, the visible list is reference only. **Save uncertain** means the upgrade could not be verified; reopen to check and use Forget if in doubt. A lost reply can follow a successful save.

For access removal, see [installation](installation.md#disconnect-or-remove-access). For platform and evidence limits, see [compatibility](compatibility.md).
