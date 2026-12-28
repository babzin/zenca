package com.zenca.mobile;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class FourPressSequenceDetectorTest {
    @Test
    public void detectsFourPressesInsideTheWindow() {
        FourPressSequenceDetector detector = new FourPressSequenceDetector();

        assertFalse(detector.registerPress(1_000L));
        assertFalse(detector.registerPress(1_500L));
        assertFalse(detector.registerPress(2_000L));
        assertTrue(detector.registerPress(3_000L));
        assertEquals(0, detector.getPressCount());
    }

    @Test
    public void expiresSequenceAfterTheWindow() {
        FourPressSequenceDetector detector = new FourPressSequenceDetector();

        assertFalse(detector.registerPress(1_000L));
        assertFalse(detector.registerPress(1_500L));
        assertFalse(detector.registerPress(4_001L));
        assertEquals(1, detector.getPressCount());
    }

    @Test
    public void acceptsPressExactlyAtWindowBoundary() {
        FourPressSequenceDetector detector = new FourPressSequenceDetector();

        assertFalse(detector.registerPress(1_000L));
        assertFalse(detector.registerPress(1_500L));
        assertFalse(detector.registerPress(2_000L));
        assertTrue(detector.registerPress(4_000L));
    }

    @Test
    public void resetsWhenMonotonicTimestampMovesBackwards() {
        FourPressSequenceDetector detector = new FourPressSequenceDetector();

        assertFalse(detector.registerPress(2_000L));
        assertFalse(detector.registerPress(2_100L));
        assertFalse(detector.registerPress(1_000L));
        assertEquals(1, detector.getPressCount());
    }

    @Test
    public void aCompletedSequenceDoesNotTriggerTwice() {
        FourPressSequenceDetector detector = new FourPressSequenceDetector();

        detector.registerPress(1_000L);
        detector.registerPress(1_100L);
        detector.registerPress(1_200L);
        assertTrue(detector.registerPress(1_300L));
        assertFalse(detector.registerPress(1_400L));
        assertEquals(1, detector.getPressCount());
    }
}
