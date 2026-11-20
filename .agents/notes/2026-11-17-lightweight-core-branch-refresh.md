# Lightweight Core branch refresh after macOS fetch interruption

The installed v0.1.101 Mac app failed in Refresh list. Its Git subprocess
reported 111,017 objects and HTTP/2 CANCEL at about 8 percent, followed by
early EOF. Selection and installation had not started. Older out-of-space
errors in the same log came from creating a worktree on a prior attempt.

The configured official origin advertised one branch, master. Both the
real metadata-only query from the existing repository and the same query
over SSH returned its advertised SHA. Fetching master alone still transfers
new history on this installation. The installed app's active version
record and tracked checkout remained on the existing commit.

- Refresh branches now reads only advertised branch names and SHA values.
- Update fetches master alone and lets Git auto-follow eligible tags.
  Development and stable version rows continue to reflect the local Git
  repository.
- Selecting a branch fetches only that branch when the listed tip is not
  cached. If it changes before the fetch, checkout is refused and the user
  can refresh. A cached matching tip can be selected without a Git network
  operation.
- A one-off transfer of master for the existing Mac repository uses the
  official upstream over the verified SSH transport. The application's
  configured origin and working checkout are separate from that transfer.

The 7 real-Git regression tests cover the metadata-only refresh, narrow
master/tag transfer, on-demand branch fetch, offline cached selection, and
a changed advertised branch tip. The renderer exercises both the new
progress and a full console buffer. Full Vitest passed with 2,120 tests and
2 skips. Format, architecture, strict OpenSpec, source size, and both builds
passed.
