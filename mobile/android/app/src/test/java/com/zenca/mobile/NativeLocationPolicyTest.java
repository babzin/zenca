package com.zenca.mobile;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class NativeLocationPolicyTest {
    private static final long NOW = 1_800_000_000_000L;

    @Test
    public void acceptsARecentForegroundFixWithValidAccuracy() {
        assertTrue(NativeLocationPolicy.isValid(6.5244, 3.3792, 35.0, NOW - 5000, NOW));
    }

    @Test
    public void rejectsCoordinatesOutsideEarthBounds() {
        assertFalse(NativeLocationPolicy.isValid(91.0, 3.3792, 35.0, NOW, NOW));
        assertFalse(NativeLocationPolicy.isValid(6.5244, -181.0, 35.0, NOW, NOW));
    }

    @Test
    public void rejectsStaleAndFutureFixes() {
        assertFalse(NativeLocationPolicy.isValid(6.5244, 3.3792, 35.0, NOW - 180_000, NOW));
        assertFalse(NativeLocationPolicy.isValid(6.5244, 3.3792, 35.0, NOW + 90_000, NOW));
    }

    @Test
    public void rejectsMissingOrExcessiveAccuracy() {
        assertFalse(NativeLocationPolicy.isValid(6.5244, 3.3792, -1.0, NOW, NOW));
        assertFalse(NativeLocationPolicy.isValid(6.5244, 3.3792, 15000.0, NOW, NOW));
    }

    @Test
    public void rejectsNonFiniteCoordinates() {
        assertFalse(NativeLocationPolicy.isValid(Double.NaN, 3.3792, 35.0, NOW, NOW));
        assertFalse(NativeLocationPolicy.isValid(6.5244, Double.POSITIVE_INFINITY, 35.0, NOW, NOW));
    }
}
