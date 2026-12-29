# Contributing to Pantry for Pebble

## Report a problem or suggest a change

Check [existing issues](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/issues) first. For a bug, include the watch model, app and Pantry versions, what you pressed, what you expected and what happened. Say whether you were shopping alone or sharing a trip, and whether it had more than one store. A short example with made-up groceries helps.

Keep account details, server addresses, shopping data, passwords and sign-in codes out of issues, logs and screenshots. For security concerns, follow [the reporting guidance](SECURITY.md).

## Make a change

1. Start a branch from the latest `main`. See [how the watch and phone work together](docs/architecture.md) and [how to build the app](docs/building.md).
2. For a behaviour change, reproduce the problem in a test first. Use synthetic responses and data. Keep the change focused and preserve the distinction between a pending edit and a confirmed one.
3. Run the [relevant tests](docs/testing.md). In your pull request against `main`, describe what changed and how to try it. Distinguish host tests, emulator checks and physical watch results. If you changed a screen, include a screenshot with sample data.
4. Update the relevant [user guide](docs/user-guide.md) or developer guide. Keep release-specific notes out of the README. Check relative links and preview the Markdown on GitHub.

Contribute original code under [GPL-3.0-only](LICENSE). Discuss third-party dependencies before adding them and preserve all applicable notices, including the bundled SDK module's [Apache licence](docs/Apache-2.0.txt).

## Publishing a release

The default branch is where users find the current source and documentation. A release branch is temporary, not a substitute for updating `main`.

1. Update the version in `package.json` and the expected `versionLabel` and error message in `tests/package.py` together. Merge the release changes into `main` first, including any changes to setup, permissions or compatibility. Review the resulting tree. Build and test that exact commit and record the PBW checksum.
2. Tag the tested commit as `v` followed by the version in `package.json`. Push `main` and the new tag, then fetch both from GitHub and check that the tag is part of `main` before publishing. For example, in a clean checkout with `origin` pointing to the project:

   ```sh
   (
     set -e
     tag="v$(node -p "require('./package.json').version")"
     git fetch origin refs/heads/main:refs/remotes/origin/main "refs/tags/$tag:refs/tags/$tag"
     test "$(git rev-parse "$tag^{commit}")" = "$(git rev-parse HEAD)"
     git merge-base --is-ancestor "$tag" origin/main
     git diff --exit-code "$tag" origin/main -- package.json src resources settings.html wscript
   )
   ```

   Stop if a check fails. Do not move a published tag. If the tested tree has changed, reconcile it and repeat validation before release.
3. Publish the tested PBW, licence texts and third-party notices with [GitHub release notes](https://github.com/NicolasDaLuzDuque/pantry-for-pebble/releases). Include the checksum, upgrade considerations and a link to the matching source tag. Check the public download against the tested file and verify that the README's latest-release link works.
4. If publishing to the Pebble Appstore, check the listing, screenshots, version and downloadable package separately. Link to the corresponding release for source and licences.
