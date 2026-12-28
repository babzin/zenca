package com.zenca.mobile;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class ForegroundSosShortcutPolicyTest {
    private static final int VOLUME_DOWN = 25;
    private static final int VOLUME_UP = 24;

    @Test
    public void countsOnlyWhenTheUserHasEnabledTheShortcut() {
        assertTrue(ForegroundSosShortcutPolicy.shouldCountPress(true, VOLUME_DOWN, VOLUME_DOWN, 0, true));
        assertFalse(ForegroundSosShortcutPolicy.shouldCountPress(false, VOLUME_DOWN, VOLUME_DOWN, 0, true));
    }

    @Test
    public void ignoresOtherKeysAndRepeatedLongPressEvents() {
        assertFalse(ForegroundSosShortcutPolicy.shouldCountPress(true, VOLUME_UP, VOLUME_DOWN, 0, true));
        assertFalse(ForegroundSosShortcutPolicy.shouldCountPress(true, VOLUME_DOWN, VOLUME_DOWN, 1, true));
        assertFalse(ForegroundSosShortcutPolicy.shouldCountPress(true, VOLUME_DOWN, VOLUME_DOWN, 0, false));
    }
}
