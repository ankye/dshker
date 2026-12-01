# Directory root shortcuts no longer mix path spellings

`resources/dshker-directory-roots.test.mjs` had been red on every Windows
checkout, and so had the `Quality` workflow's Windows job, since the drive /
volume shortcut plugin was added. The failing test is
`apply > decorates the capability the composed picker serves`: it hands the
decorated picker a POSIX root listing (`path: '/'`) and expects the backend's
own object back, but on a Windows host the decorator appended `C:\`, `D:\`, …

## Cause

`shortcutRows()` filtered by ancestry, duplicates and the _host platform_, but
never by the spelling the backend listed with. `apply()` takes no seams, so the
test ran with the real host platform and the real filesystem: on Windows the
enumerated drive roots passed every filter for a `/` listing and were prepended
to a level that is not drive-qualified. The mirror case was equally wrong: a
Windows listing would accept `/` or `/Volumes/...` rows.

The DSH browse backend (`packages/host/directory-picker-browse`) returns
`resolve(path ?? home)`, so a Windows listing is always drive-qualified or UNC
and a POSIX listing always starts with `/`. A row in the other spelling is not a
path that level can enter.

## Fix

- `resources/dshker-directory-roots.mjs`: new `pathSpace(value)` classifies an
  absolute path as `windows` (drive-qualified, UNC, or root-relative backslash)
  or `posix`; `shortcutRows()` skips a root whose spelling differs from the
  listing's. The host platform still decides which roots are enumerated; it no
  longer decides whether one may appear in a given level.
- `resources/dshker-directory-roots.test.mjs`: `pathSpace` cases plus three
  `shortcutRows` cases (POSIX level with Windows roots, Windows level with POSIX
  roots, both spellings offered side by side). 33 tests, all green on Windows.
- OpenSpec `add-directory-root-shortcuts`: task 1.7 and the requirement
  "Root shortcuts stay in the listing's path spelling".

## Machine note: `TEMP=C:\Windows\TEMP` explains the other local reds

The same checkout also failed `tools/headless-core-smoke.test.mjs` and, under
`go test`, `internal/runtimeowner`, `internal/runtimebridge` (directory),
`internal/gitcheckout` and `internal/core` with
`runtime.owner_configuration_invalid` / `temp dir: Access is denied.`. Those are
not code defects: this machine's `TEMP`/`TMP` point at `C:\Windows\TEMP`, whose
DACL cannot be read by the current user, so `realpath` on a directory created
there fails.

Re-running with a workspace temp directory proves it:

```powershell
$env:TEMP = "$PWD\.run\tmp"; $env:TMP = $env:TEMP
node tools/headless-core-smoke.mjs --json   # ok: true, no failures
cd networking; go test ./internal/runtimeowner/ ./internal/runtimebridge/ ./internal/gitcheckout/ ./internal/core/
# ok, ok, ok, ok
```

CI (ubuntu + windows runners) never sees this because their temp directories are
user-writable. A permanent fix on this machine is to point the user's
`TEMP`/`TMP` at `%USERPROFILE%\AppData\Local\Temp`.
