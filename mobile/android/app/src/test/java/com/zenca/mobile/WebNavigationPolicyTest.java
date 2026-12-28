package com.zenca.mobile;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class WebNavigationPolicyTest {
    @Test
    public void keepsSecureLocalAppAssetsInsideTheWebView() {
        assertTrue(WebNavigationPolicy.isInternalAssetUrl(
                "https", "appassets.androidplatform.net", "/assets/index.js"
        ));
    }

    @Test
    public void rejectsLookalikeHostsFromInternalNavigation() {
        assertFalse(WebNavigationPolicy.isInternalAssetUrl(
                "https", "appassets.androidplatform.net.attacker.example", "/assets/index.js"
        ));
    }

    @Test
    public void rejectsCleartextLocalOrigin() {
        assertFalse(WebNavigationPolicy.isInternalAssetUrl(
                "http", "appassets.androidplatform.net", "/assets/index.js"
        ));
    }

    @Test
    public void onlyHttpSchemesCanBeOpenedAsExternalWebLinks() {
        assertTrue(WebNavigationPolicy.isExternalWebUrl("https"));
        assertTrue(WebNavigationPolicy.isExternalWebUrl("http"));
        assertFalse(WebNavigationPolicy.isExternalWebUrl("javascript"));
        assertFalse(WebNavigationPolicy.isExternalWebUrl("file"));
    }

    @Test
    public void onlySmsSchemesCanOpenTheNativeMessageComposer() {
        assertTrue(WebNavigationPolicy.isSmsComposeUri("sms"));
        assertTrue(WebNavigationPolicy.isSmsComposeUri("smsto"));
        assertFalse(WebNavigationPolicy.isSmsComposeUri("mailto"));
        assertFalse(WebNavigationPolicy.isSmsComposeUri("javascript"));
        assertFalse(WebNavigationPolicy.isSmsComposeUri("file"));
    }
}
