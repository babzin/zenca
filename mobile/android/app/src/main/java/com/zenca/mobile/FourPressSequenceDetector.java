package com.zenca.mobile;

/**
 * Detects a short, foreground-only press sequence.
 *
 * This class does not send an SOS or perform any network operation.
 */
public final class FourPressSequenceDetector {
    private final int requiredPresses;
    private final long windowMillis;
    private int pressCount;
    private long firstPressAt = -1L;

    public FourPressSequenceDetector() {
        this(4, 3_000L);
    }

    public FourPressSequenceDetector(int requiredPresses, long windowMillis) {
        if (requiredPresses < 2) {
            throw new IllegalArgumentException("requiredPresses must be at least 2");
        }
        if (windowMillis <= 0L) {
            throw new IllegalArgumentException("windowMillis must be positive");
        }
        this.requiredPresses = requiredPresses;
        this.windowMillis = windowMillis;
    }

    /**
     * Records one physical key-down event. Returns true exactly when a full
     * sequence completes. Timestamps must use a monotonic clock.
     */
    public boolean registerPress(long nowMillis) {
        if (pressCount == 0 || nowMillis < firstPressAt
                || nowMillis - firstPressAt > windowMillis) {
            pressCount = 0;
            firstPressAt = nowMillis;
        }

        pressCount++;
        if (pressCount >= requiredPresses) {
            reset();
            return true;
        }
        return false;
    }

    public int getPressCount() {
        return pressCount;
    }

    public int getRequiredPresses() {
        return requiredPresses;
    }

    public void reset() {
        pressCount = 0;
        firstPressAt = -1L;
    }
}
