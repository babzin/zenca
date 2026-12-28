package com.zenca.mobile;

/**
 * Small, deterministic navigation policy for the native WebView shell.
 */
public final class WebNavigationPolicy {
    private static final String LOCAL_ASSET_HOST = "appassets.androidplatform.net";

    private WebNavigationPolicy() {}

    public static boolean isInternalAssetUrl(String scheme, String host, String path) {
        return "https".equalsIgnoreCase(scheme)
                && LOCAL_ASSET_HOST.equalsIgnoreCase(host)
                && path != null
                && ("/".equals(path) || path.startsWith("/"));
    }

    public static boolean isExternalWebUrl(String scheme) {
        return "https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme);
    }
}
