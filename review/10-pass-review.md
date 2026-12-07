# Podroom: 10 review iterations

Date: 2026-12-08 JST. Source target: Broadcast Console (first displayed Product Design image).
Each pass reviews the completed redesign under a distinct real user task, records evidence, applies a correction where needed, then verifies the affected result. These are not ten repetitions of the same test.

## 1. Visual hierarchy and reference comparison
Evidence: `/workspace/shared/podroom-console-initial.jpg`, `/workspace/shared/podroom-comparison-initial.jpg`.
Found P2: static instruction notice and oversized vertical gaps pushed microphone controls below a normal laptop viewport. Removed the redundant initial notice (real status/errors still show), tightened header, transport and channel spacing. Intentional differences from mock: one record action instead of duplicated buttons; episode-name editing; both participant gains; labels on transport actions for accessibility.
Verification: final screenshot comparison is tracked in `design-qa.md` after publication.

## 2. First microphone setup
Browser evidence: clicking マイクを接続 on a device-less Cloud machine produces the Japanese recovery message and leaves demo input available.
Found P1: device selection became disabled after the first permission grant, so users could not choose another microphone. Added live input switching (WebRTC sender and PCM capture source updated), disabled switching during recording, and clean rollback on failed acquisition. Added a shared pending connection promise to prevent double-click capture requests. A failed AudioWorklet initialization now closes its incomplete context so retries can work. Device-ended events preserve current recording and offer reconnect.
Verification: syntax checks; physical microphone switching cannot be tested on this device-less machine and remains an explicit hardware test gap.

## 3. Guest invitation and connection recovery
Evidence: browser successfully issued a secret invitation on the public PeerJS broker and opened the guest invitation view. Two-tab connection test initiated; final network result recorded below.
Found P1: failed host/join initialization left a connection object with no enabled exit path. Added pending button locks, cleanup on failure, retryable join, and an enabled exit while waiting. Existing invites now reopen instead of raising an error. Guest view now explains that the host controls recording and disables impossible local start/stop actions. Added explicit warning on remote recording-start failure so a host does not silently continue believing both originals exist.
Verification: syntax and RTC auth/backpressure tests; live two-tab outcome pending final smoke check.

## 4. Recording lifecycle and navigation
Browser evidence: demo input starts PCM capture; timer advances, start/invite/mode controls lock, stop remains enabled. Storage is awaited before showing editing.
Found P1: navigating to Help or Library during recording hid the only stop control. Added a persistent recording-return action outside Studio. Worklet stop now resumes its AudioContext before awaiting its stop barrier. Saving state locks repeat stop clicks; unload guard covers the finishing/transfer phase as well as active capture.
Verification: browser recording/stop and persisted waveform tested again in passes 5–6; syntax and audio edit tests pass.

## 5. Non-destructive editing and export
Browser: recorded 33.62 seconds of demo input, trimmed to 0.5–2.5 sec, removed 1.0–1.5 sec, exported WAV. Parsed actual browser download: format 3 Float32, 48kHz, exactly 1.5 sec.
Found P2: editor duration showed source duration after cuts; Undo looked actionable with no history; cut validation ignored positive track offsets; stopping a preview could asynchronously clear a new source. Fixed edited-duration calculation, Undo disabled state, aligned-length validation and source-specific onended cleanup. Source audio remains unchanged.
Verification: exported file header/length assertions plus existing cut/overlap/WAV tests. Final browser pass verifies the corrected 1.50 sec display.

## 6. Saved recordings, recovery and edit persistence
Reviewed IndexedDB chunk recovery and library metadata against the browser recording generated in pass 5.
Found P1/P2: edit settings disappeared when reopening a saved recording; cross-tab localStorage snapshots could hide the other tab's session; receiving a guest original reset edits already underway. Added device-local edit snapshots (trim, cuts, fades, gains, offsets and title), restored on reopening. Library now reconciles with actual IndexedDB session metadata, preserving interrupted recordings and actual durations. Receiving a remote original preserves current editing decisions. Added safe JSON parsing and storage failure notices.
Verification: final browser reopen after reload checks persisted cuts and edited duration; IndexedDB remains the source of audio truth. No cloud storage is implied.
