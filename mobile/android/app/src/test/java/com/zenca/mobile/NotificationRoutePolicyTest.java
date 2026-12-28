package com.zenca.mobile;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public final class NotificationRoutePolicyTest {
    @Test
    public void allowsAnInternalAlertRoute() {
        assertEquals(
                "/alert/123e4567-e89b-12d3-a456-426614174000",
                NotificationRoutePolicy.safeRoute(
                        "/alert/123e4567-e89b-12d3-a456-426614174000"
                )
        );
    }

    @Test
    public void rejectsExternalAndProtocolRelativeDestinations() {
        assertEquals("/", NotificationRoutePolicy.safeRoute("https://attacker.example"));
        assertEquals("/", NotificationRoutePolicy.safeRoute("//attacker.example/path"));
    }

    @Test
    public void rejectsPathTraversalAndEncodedSeparators() {
        assertEquals("/", NotificationRoutePolicy.safeRoute("/../../private"));
        assertEquals("/", NotificationRoutePolicy.safeRoute("/%2e%2e/private"));
        assertEquals("/", NotificationRoutePolicy.safeRoute("/%2f%2fattacker.example"));
    }

    @Test
    public void rejectsBackslashesAndControlCharacters() {
        assertEquals("/", NotificationRoutePolicy.safeRoute("/\\\\attacker"));
        assertEquals("/", NotificationRoutePolicy.safeRoute("/alert/123\nnext"));
    }

    @Test
    public void rejectsNullAndOversizedRoutes() {
        assertEquals("/", NotificationRoutePolicy.safeRoute(null));
        assertEquals("/", NotificationRoutePolicy.safeRoute("/" + "a".repeat(513)));
    }
}
