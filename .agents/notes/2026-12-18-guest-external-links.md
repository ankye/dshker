# Agent Note: guest external links open in the system browser

## Symptom

Clicking an HTTP(S) link in the DSH Web page embedded in the Launcher did
nothing. The same DSH Web page opened directly in Chrome opened a new tab.

## Cause

DSH's `web` profile keeps `ui-sidebar-browser` disabled, so chat HTTP(S) links
take `ui-chat`'s fallback `window.open(url, '_blank', 'noopener,noreferrer')`.
The Launcher's guest policy in `electron/main/security.ts` denied every guest
window and every non-loopback `will-navigate` without forwarding the target,
so the click was swallowed. The Run page's address field also accepts only
loopback addresses.

## Fix

The guest still cannot open windows or navigate away from loopback. Its
window-open handler and non-loopback `will-navigate` handler now pass valid
HTTP(S) targets to `shell.openExternal` before refusing the guest action.
Malformed URLs and non-HTTP(S) schemes (`file:`, `javascript:`, etc.) stay
refused and never reach the OS handler.

## Verification

- `electron/main/security.test.ts` covers external HTTP(S) window-open and
  navigation handoff, loopback navigation remaining in the guest, and refused
  schemes never reaching the system browser.
- Implementation lives beside the existing isolated-guest attach policy; no
  renderer capability, IPC channel, or partition rule changes.
