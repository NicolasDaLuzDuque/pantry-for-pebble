# Security

## Reporting a concern

GitHub private vulnerability reporting is currently disabled for this repository. Do not post passwords, tokens, private URLs, personal data or other sensitive material in a public issue. If a concern can be described safely without revealing sensitive details or actionable exploitation information, open a GitHub issue with a minimal, redacted description. Do not include real credentials, screenshots containing them, or diagnostic logs containing private data. Revoke any exposed app password in Nextcloud immediately.

## Protect your account

Use a separate, approved, limited Nextcloud account and a dedicated revocable app password. The app cannot verify account isolation or distinguish that password from a normal password. An app password may grant access beyond Pantry, and a temporary trip does not restrict access to unrelated files, contacts or other data. Never use your personal account, main password, or a token used elsewhere; do not send credentials to an assistant.

**Sign in and save** stores the app password as readable text in the official Pebble app's private phone preferences, not in a vault. Backups or device transfers may copy or restore it. A same-UUID update can read it; the UUID does not establish who authored an update. Install only trusted packages. The comparison code and watch approval are not cryptographic proof of a physical press or protection against an untrusted host, WebView, companion log or spoofed interface.

Signing in authorizes watch cart changes, eligible Undo and planned-store switching on current and future eligible trips. Shared trips need a separate watch approval for each connection. Opening settings and approval alone do not change Pantry. Shared changes affect other shoppers; simultaneous edits and store switches can race. Check the phone after any uncertain result.

**Disconnect** ends active access but retains the saved login. To remove it, use **Forget saved sign-in → Forget and disconnect** in phone settings. Revoke the dedicated app password in **Nextcloud → Settings → Security** if you no longer need it or suspect exposure. Forget cannot retract a request already sent, revoke the password, or remove backups. Uninstalling the app does not guarantee deletion.

See [installation](docs/installation.md), [troubleshooting](docs/troubleshooting.md), and [compatibility and evidence limits](docs/compatibility.md).
