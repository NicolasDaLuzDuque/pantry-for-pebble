# Building

The project builds a Pebble Time 2 / Emery PBW with the Pebble SDK. The release was built with Pebble Tool 5.3.0 and SDK 4.44. Activate your own Pebble toolchain before running the commands below; toolchain installation depends on your platform. Node.js, Python 3, a C compiler and standard archive utilities are useful for the [tests](testing.md). No `npm install` is required for the release's documented workflow.

From the repository root:

```sh
command -v pebble
pebble --version
pebble build
pbw="build/$(basename "$PWD").pbw"
unzip -t "$pbw"
unzip -Z1 "$pbw"
sha256sum "$pbw"
```

The build timestamp can change the archive hash, so use the already tested PBW for independent verification rather than rebuilding and expecting an identical hash. The documented SDK linker emits an RWX LOAD warning. The package includes `settings.html`, the watch binary and companion JavaScript; [testing](testing.md) describes the package checks.

For installation without building, use the [Pebble app store](https://apps.repebble.com/004635ce6f5547328b8df31c) or [latest release](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/releases/latest).
