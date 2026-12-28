package com.zenca.mobile;

/** Pure policy gate for the optional foreground volume-key shortcut. */
public final class ForegroundSosShortcutPolicy {
    private ForegroundSosShortcutPolicy() {}

    public static boolean shouldCountPress(
            boolean enabled,
            int keyCode,
            int volumeDownKeyCode,
            int repeatCount,
            boolean keyDown
    ) {
        return enabled && keyDown && keyCode == volumeDownKeyCode && repeatCount == 0;
    }
}
