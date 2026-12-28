# Zenca Phase 19 — Foreground Native SOS Confirmation

**Status:** The Android foreground volume-key shortcut, opt-in controls, confirmation dialog and existing authenticated SOS workflow integration are implemented in source. Real-device hardware behaviour and live alert delivery remain unverified.

## Implemented

- Added an explicit Android app-menu opt-in for the volume-key SOS shortcut. It is disabled by default and can be disabled again at any time.
- While the Android app is open and visible, four Volume Down key-down presses within three seconds trigger a native-to-WebView event. The system volume behaviour is preserved.
- The trigger routes the existing React app to the citizen dashboard and opens a 10-second confirmation prompt.
- No alert is sent automatically. The user must explicitly confirm; cancelling or letting the prompt expire sends nothing.
- If no fresh location is available, confirmation remains disabled. The user can request a one-shot location from the Android menu; the app does not request location automatically from the shortcut.
- Confirmed requests use the existing authenticated `alert-workflow` create action, existing device UUID and a stable request UUID. Retries of the same confirmation reuse that request ID to avoid duplicate alert creation.
- Existing alert creation, guardian matching and notification queueing remain server-authoritative.
- The existing big in-app SOS control remains available.
- The separate **Volume-key test** screen remains local-only and never sends an alert.

## Platform limitations

The shortcut is intentionally foreground-only. It is not claimed to work when Zenca is backgrounded, the screen is locked/off, the app process is stopped or force-stopped, the device is rebooting, or an OEM/OS policy prevents Activity key delivery. Android does not provide ordinary apps a universal guarantee of background volume-key monitoring.

Normal system volume control remains active. The shortcut is off until the user reads and accepts the explanation in the Android app menu.

## Safety and status semantics

- Four presses open a confirmation; they do not create an alert.
- A fresh location is required for this SOS workflow. If unavailable, the user must share one from the app menu or use another appropriate emergency channel.
- The alert result is the backend's actual response. Alert creation, guardian assignment, notification queueing, provider acceptance and recipient delivery remain distinct states.
- Zenca is not a replacement for local emergency services.

## Validation and limits

- CI must pass frontend build/audit and platform tests, database migration/security tests, Edge Function checks, release preflight, Android unit tests and debug APK assembly.
- Existing detector unit tests cover four presses, timing windows, reset and invalid timestamps. The Android build proves compilation, not hardware detection on physical devices.
- No physical-device matrix, screen-locked test, background test, OEM battery test or live staging SOS delivery was available.
- Before relying on this shortcut, test on multiple Android versions and manufacturers, record false activations/missed triggers and document the supported matrix. Do not advertise unsupported states.
- SMS/WhatsApp delivery, background SOS, lock-screen key detection and iOS volume-button support are not included.
