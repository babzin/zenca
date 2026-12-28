package com.zenca.mobile;

/** Pure policy gate for the optional foreground volume-key shortcut. */
public final class ForegroundSosShortcutPolicy {
    private ForegroundSosShortcutPolicy() {}

    public static boolean shouldCountPress(
            boolean enabled,
            int keyCode,
            int volumeDownKeyCode,
            int repeatCount
    ) {
        return enabled && keyCode == volumeDownKeyCode && repeatCount == 0;
    }
}
