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

## 7. Narrow mobile layout
Evidence: actual browser viewport 341 CSS px wide; `scrollWidth === innerWidth` (341), screenshot `/workspace/shared/podroom-mobile-studio.jpg` and editor screenshot `/workspace/shared/podroom-mobile341.jpg`. Desktop was resized via the native window/DevTools divider; this is a responsive browser test, not a physical iPhone test.
Found P2: episode title and connection copy crowded the same mobile row; controls had unnecessarily small 13px labels; transport stayed sticky even outside recording. Stacked session metadata on phones, increased critical labels to 14px, and restricted sticky transport to active recording. Added explicit Guide accessible name after its visual label is hidden on phones.
Verification: no horizontal overflow at 341px. Final recapture after CSS deployment verifies stack and labels. Physical mobile audio and background capture remain untested.

## 8. Keyboard, names and contrast
Evidence: keyboard Enter activated the Studio navigation in the 341px browser test; visible focus outline rendered. All critical form fields have explicit or wrapping labels. Measured token contrast: main text/background 15.6:1, muted text/background 7.4:1, record action dark text/orange 6.6:1 (rounded values in command output).
Found P1/P2: hidden mobile Guide label made its icon-only button unnamed; changing hash through Skip/Brand could destroy guest invite parameters; file input was nested inside a button; dropdown caret was too dark. Added explicit accessible name, preserved initial invite parameters and hash-safe navigation, moved file input outside its trigger, recolored the official Phosphor caret. View transitions move focus to headings on user actions; errors announce as alerts. Reduced-motion preference is honored.
Verification: keyboard activation observed; HTML DOM labels checked; no claim of complete screen-reader conformance.

## 9. Errors, privacy and data preservation
Reviewed failed microphone acquisition (observed in pass 2), failed two-tab ICE connection (observed in pass 3), unsupported file decoding, TURN storage, and repeated recording while previewing.
Found P1/P2: failed file imports cleared the current session association; third+ files were silently ignored; starting a new capture could leave preview audio playing; imported edits received a misleading claim that originals were in the library. Decode errors were technical English. Fixed all five paths. Added explicit TURN credential storage disclosure and a clear-setting control. Browser scripts/worklets stay under the existing CSP; no unsafe-inline/eval added.
Verification: syntax and 12 audio/transport tests passed; final browser checks cover invalid edit ranges and retry. Network limitation: secret invitation issuance works, but this Cloud browser's 2-tab ICE path timed out; no claim of real-network call validation.

## 10. Final public-site smoke review and correction
Public origin: https://podroom.peipeipe.workers.dev/ .
Observed: 33.62-sec recording survived reload; reopening restored trim 0.5–2.5 and cut 1.0–1.5, with output duration 1.50 sec. Invalid end-before-start was rejected with a Japanese error and no download. A second 8.33-sec recording could navigate to Guide, return through the recording action, stop, save and display its waveform.
Found P2 during this final pass: cuts restored after a reload had no undo history, so the user could not remove them. Added an individually labelled cancel action for each saved cut. Re-tested: removing saved 1.0–1.5 cut changes output to 2.00 sec; undo restores it to 1.50 sec.
Final visual evidence: `desktop-final.jpg`, `editor-final.jpg`, `comparison-final.jpg`, `comparison-controls.jpg`. Responsive evidence: 341px browser capture in `mobile-341-review.jpg` (pass 7), and latest 731px layout had no horizontal overflow. Extreme 150px DevTools captures were rejected as outside the supported phone-sized test; they are not presented as valid mobile screenshots. Physical iPhone/Android capture remains untested.
DOM contract verification passed (unique IDs, all application targets and image assets present). All 12 audio/RTC/PCM tests and build passed. No app-origin console errors were found in the inspected final browser trace; browser-extension metadata errors were excluded.

## Result and remaining limits
Ten distinct review/correction passes completed. The public redesign and tested local recording/edit/export/reopen flow are ready to use. Design QA is documented separately. This is not a claim of defect-free software: actual two-device calls, physical microphone switching, restrictive NAT traversal, and long-session memory limits still require hardware/network validation. In the Cloud two-tab test invitation issuance succeeded but ICE/data connection timed out; no cause or successful real-network audio call is asserted. TURN remains user-configurable rather than silently using a third-party relay.
