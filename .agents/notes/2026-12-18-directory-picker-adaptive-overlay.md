# Agent Note: adaptive directory-picker overlay for DSH 0.3

## Symptom

After the Launcher's managed Core moved to DSH `0.3.0-rc.4`, the DSH Web view
inside the Launcher no longer showed the "add workspace" entry in the workspace
picker. Opening the same DSH Web UI directly in a browser still showed it.

## Cause

DSH commit `9806fda552` (2026-12-03) changed the directory-picker composition:
the concrete `ui-directory-picker-browse` and `ui-directory-picker-native`
packages now only register Component Factories. The adaptive
`@deepseek-ai/dsh-host-directory-picker-auto` browser face is the single plugin
that reads the boot advertisement, registers `directory.browser`, and occupies
`conversation.hero.workspace.directoryFlow`, `sidebar.workspaces.directoryFlow`,
and `workspace.picker.directoryFlow`.

The Launcher overlay from 0.1.98 disabled the adaptive row
`directory-picker` and inserted the concrete browse backend plus
`ui-directory-picker-browse`. Under the new composition that removed the only
occupant of the workspace directory-flow holes. `ui-workspace` hides every
add-workspace affordance while the hole is empty, which is the missing entry.

## Fix

`resources/dsh-launcher-verbose-logging.patch.yml` now:

- leaves the bundle's adaptive `directory-picker` row enabled;
- removes the inserted concrete backend and client UI rows;
- patches the `connection` row to append the reserved non-loopback authority
  `directory-picker.launcher.invalid` to `trustedHosts`.

The adaptive picker resolves `browse` whenever the deployment trusts a
non-loopback authority. The `.invalid` name cannot resolve or become a real
origin; its only effect here is selecting the in-page browse backend so paired
remote computers still see the picker. The Launcher-owned
`./dshker-directory-roots.mjs` plugin still decorates the mounted browse
capability.

## Verification

- DSH `0.3.0-rc.4` (`22a53e17`) `web --dump-config` with this overlay exits 0;
  the composed tree keeps `directory-picker` on
  `@deepseek-ai/dsh-host-directory-picker-auto`, has no inserted concrete picker
  rows, and carries the `connection.trustedHosts` overlay expression.
- `isRemoteAuthority('directory-picker.launcher.invalid')` is `true`;
  `resolveDirectoryPickerBackend` with `allowsRemoteAuthorities: true` returns
  `browse`.
- `electron/main/managed/launcher-dsh-patch.test.ts` asserts the new overlay
  shape and continues to cover the relative roots-plugin insertion and packaged
  resource geometry.
