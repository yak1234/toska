# Toska Dev QA on macOS

Run `bash agent/qa-dev.sh` from the checkout. The first line links to an automatically refreshing report under `_package/qa`. Keep the Dev app idle during the run. The command uses the installed Dev node runtime, Swift, uv, PyQt6 and NumPy. It needs an English Dev menu, macOS Accessibility permission for the runner, and a connected ChatGPT painter. The two live turns use the configured Codex account and may consume plan usage. No Squish installation is needed.

The runner checks the bridge owner and profile on port 5680, hides only Toska Dev, and checks that it stays hidden after the dock and painting tests. For a fresh launch use `open -gj "$HOME/Applications/Toska Dev.app" --args --nosplash` and wait for the Dev bridge. Keep reports in the background. When the user needs to interact with Dev, run `swift agent/qa/visibility.swift "$pid" handoff` with the Dev bridge PID, then use `hide` after the handoff. A transient connection error alone does not require bringing Dev forward. The Qt test uses actual panel widgets with the simulated host from the tab tests. The separate live check toggles the Creative Agent dock through the macOS accessibility menu and restores its original state. It does not type into the artist's panel.

The live test companion opens its own copy of a generated 512 × 384 test fixture. It requests a blue circle and then a green one. It only answers a matching plan-or-act question with “Just do it”. Any other decision, model failure, timeout or missing move stops the run. The painter is GPT-6 Astra with Luna routing off. Test decisions are deterministic. Network replies and model outputs can vary.

The runner reads the merged image and layer tree from each saved KRA. It measures target colour, coverage, spill outside a 58 px radius, and changes in the protected half. A difference of up to 8 per channel is tolerated. Each save must retain the dimensions and at least two visible paint layers. The temporary PNG and KRA are closed and removed by the test companion. The report directory retains the two checkpoints, images, metrics and logs locally.

## Promotion

`agent/release.sh --push` runs this suite afresh after packaging and before creating the GitHub release or uploading the Sparkle feed. The script still publishes the source branch earlier in the process. Dev must already be built from the release commit with matching native stamp and bundled companion and plugin build IDs. A local snapshot cannot authorize promotion. A missing dependency, failed check, or mismatched app stops the release. No previous report is accepted. To check an existing packaged app without publishing, pass `--candidate /path/to/Toska.app` to the QA command.

This smoke test covers bounded painting requests. It does not qualify a model for artistic decisions, assess a complete composition, or test the Sparkle installation itself.

## Sparkle distribution

Run `/usr/bin/python3 -IB agent/sparkle_status.py` to compare the stable appcast, the installed stable build, and Dev. The optional `--archive /path/to/Toska-VERSION.dmg` checks a previously published DMG beside its packaged Toska.app. Use `--stage /path/to/Toska-VERSION.dmg` for the new release, with its generated feed in the sibling feed directory. These commands do not install updates or use signing credentials.

Keep Dev on its local build path with no stable feed. A future remotely distributed Dev app needs an independent appcast, Dev-specific archives and a dedicated signing key. Sparkle channels always include the default channel. They cannot isolate two permanent application identities. See [Sparkle publishing](https://sparkle-project.org/documentation/publishing/) and [updater preferences](https://sparkle-project.org/documentation/customization/).

The release preflight verifies the Dev build against the source commit before publishing. After the live suite, the stable release check requires one full default-channel item and a build number above the public and locally installed stable builds. It checks the stable app identity, feed and key, exact versioned GitHub download URL, length, and Ed25519 signature of the actual DMG. An unavailable live feed stops promotion. Keep the last good release. For recovery, build the fix with a higher build number and run the full suite again. Reverting only the appcast will not downgrade clients.

## GitHub Actions and Mac handoff

Pull requests run the agent suites and synthetic SAM and Real-ESRGAN checks. Linux is advisory. For public main pushes and manual runs on main, the two required macOS jobs gate an Apple Silicon build with compiler caching. The hosted job runs the native suite and produces an ad hoc signed Toska Dev archive with no Sparkle feed. Actions keeps the archive and checksum for seven days. The hosted machine receives no artist profile, personal model credentials or release keys.

After source publication and a successful run, use `python3 -IB agent/fetch_dev_candidate.py` from the matching clean checkout. It checks the current public main commit, successful workflow, archive checksum, code signature, native stamp, app identity and companion manifests. A replayed commit must match the local publish map and Git tree. Candidates are kept under `_package/candidates/<commit>-<run>/`. The checksum checks for corruption. Trust in the build comes from the repository and its main workflow.

Staging leaves both installed apps alone. The automatic job below performs its own fresh download, then checks the staged copy before stopping Dev. A staged candidate alone cannot authorize a stable update. The live Mac checks and exact companion build ID comparison still apply, including when local signing changes the payload. In that case rebuild Dev locally with the matching signing configuration in a dedicated checkout using `agent/build-macos.sh --tests --dev` and `agent/package-app.sh "$PWD/_install" --no-feed`. Never point Dev at the stable appcast.

### Optional local Dev updater

Use a trusted checkout that follows integrated source. The updater never pulls or resets it. Each poll needs a matching clean tracked tree, authenticated GitHub CLI, uv, Xcode command line tools, and a signed-in Toska Dev. The automatic job uses `--native-dock` to test the real Qt dock on the first saved QA move without macOS Accessibility permission. Dev must have exactly one matching QA document and restore the dock to its initial state.

If the main repository lives in Documents, launchd may be unable to read its Git metadata. Use a separate clone outside Documents. The publisher recognizes only the dedicated path below, requires explicit opt-in in the clone's local Git config, and refuses to overwrite local changes. After a successful public push it refreshes this clone from the same local public commit. To initialize it from an already published main branch, run

```sh
git clone --depth=1 https://github.com/yak1234/toska.git "$HOME/.local/share/toska-dev/qa-source"
cd "$HOME/.local/share/toska-dev/qa-source"
git config --local toska.managedDev true
```

Live QA uses the Dev account and may consume model credits. The stable app and its Sparkle feed stay outside this job.

For one deployment run `/usr/bin/python3 -IB agent/dev_deploy.py --apply`. For automatic checks at login and every 15 minutes, generate the LaunchAgent from that checkout and register it in the logged-in macOS session.

```sh
job="$HOME/Library/LaunchAgents/local.toskadev.deploy.plist"
mkdir -p "$HOME/Library/LaunchAgents"
/usr/bin/python3 -IB agent/dev_deploy.py --plist > "$job"
plutil -lint "$job" && launchctl bootstrap "gui/$(id -u)" "$job"
```

To disable, wait for any active QA to finish, run `launchctl bootout "gui/$(id -u)/local.toskadev.deploy"`, then remove that plist. The job log is in `~/Library/Logs/ToskaDev-deploy.log`. Per-run results live in `~/Library/Application Support/ToskaDev/deployments`. An open Dev canvas defers the update. A failed attempt is recorded once per commit and workflow run. Start a fresh manual workflow run to retry.

The updater keeps the prior bundle until live QA passes. On failure it requests a normal quit and restores and relaunches the prior version when safe. This restores the app bundle only. Dev preferences and documents are unchanged by the swap. If shutdown is unsafe or the swap was interrupted, pause the job and inspect `~/Applications/.toska-dev-swap/previous`, the installed Dev bundle and the deployment log. Preserve any open work and verify the recovered app before clearing the transaction directory or the `active` marker. Never discard the only working copy.
