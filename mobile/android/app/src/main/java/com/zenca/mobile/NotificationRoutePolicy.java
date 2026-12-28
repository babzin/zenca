package com.zenca.mobile;

/**
 * Restricts notification destinations to in-app relative paths.
 */
public final class NotificationRoutePolicy {
    private NotificationRoutePolicy() {}

    public static String safeRoute(String candidate) {
        if (candidate == null || candidate.isEmpty() || candidate.length() > 512) {
            return "/";
        }
        if (!candidate.startsWith("/") || candidate.startsWith("//")
                || candidate.contains("..") || candidate.contains("\\")
                || candidate.contains(":") || candidate.contains("\r")
                || candidate.contains("\n")
                || candidate.matches("(?i).*%(2e|2f|5c).*")) {
            return "/";
        }
        return candidate;
    }
}
