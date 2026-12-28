package com.zenca.mobile;

/**
 * Validates a one-shot foreground location before it is shared with Zenca.
 */
public final class NativeLocationPolicy {
    private static final long MAX_FIX_AGE_MS = 2 * 60 * 1000L;
    private static final long MAX_FUTURE_SKEW_MS = 60 * 1000L;
    private static final double MAX_ACCURACY_METRES = 10000.0;

    private NativeLocationPolicy() {}

    public static boolean isValid(
            double latitude,
            double longitude,
            double accuracyMetres,
            long capturedAtMillis,
            long nowMillis
    ) {
        return Double.isFinite(latitude)
                && latitude >= -90.0 && latitude <= 90.0
                && Double.isFinite(longitude)
                && longitude >= -180.0 && longitude <= 180.0
                && Double.isFinite(accuracyMetres)
                && accuracyMetres >= 0.0
                && accuracyMetres <= MAX_ACCURACY_METRES
                && capturedAtMillis > 0
                && capturedAtMillis >= nowMillis - MAX_FIX_AGE_MS
                && capturedAtMillis <= nowMillis + MAX_FUTURE_SKEW_MS;
    }
}
