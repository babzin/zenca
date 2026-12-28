package com.zenca.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Menu;
import android.view.MenuItem;
import android.view.KeyEvent;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.UUID;

public final class MainActivity extends Activity {
    public static final String ACTION_NATIVE_FCM_TOKEN_UPDATED =
            "com.zenca.mobile.NATIVE_FCM_TOKEN_UPDATED";

    private static final int MENU_VOLUME_TEST = 101;
    private static final int MENU_ENABLE_NATIVE_PUSH = 102;
    private static final int MENU_DISABLE_NATIVE_PUSH = 103;
    private static final int MENU_SHARE_LOCATION = 104;
    private static final int MENU_CLEAR_LOCATION = 105;
    private static final int MENU_SEND_SOS = 106;
    private static final int MENU_ENABLE_SOS_SHORTCUT = 107;
    private static final int MENU_DISABLE_SOS_SHORTCUT = 108;
    private static final int REQUEST_POST_NOTIFICATIONS = 201;
    private static final int REQUEST_LOCATION_PERMISSIONS = 202;
    private static final int REQUEST_SOS_LOCATION = 203;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private static final String PUSH_PREFS = "zenca_native_push";
    private static final String SOS_PREFS = "zenca_native_sos";
    private static final String PREF_SOS_SHORTCUT_ENABLED = "foreground_shortcut_enabled";
    private static final String PREF_FCM_TOKEN = "fcm_token";
    private static final String PREF_DISABLE_PENDING = "disable_pending";

    private WebView webView;
    private boolean webPageReady;
    private boolean tokenReceiverRegistered;
    private String pendingRoute;
    private Location pendingLocationFix;
    private boolean pendingLocationClear;
    private String pendingSosPayload;
    private final FourPressSequenceDetector sosShortcutDetector = new FourPressSequenceDetector();

    private final BroadcastReceiver tokenReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String token = intent.getStringExtra("token");
            if (token == null || token.isEmpty()) return;

            saveFcmToken(token);
            if (areNotificationsEnabled()) {
                injectNativeFcmToken(token);
            } else {
                disableNativeNotifications(false);
            }
            invalidateOptionsMenu();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        pendingRoute = routeFromIntent(getIntent());

        if (!hasBundledWebApp()) {
            TextView missingBundle = new TextView(this);
            missingBundle.setText(
                    "Zenca's web bundle is missing. Build the React app and copy its dist "
                            + "contents into mobile/android/app/src/main/assets before building."
            );
            missingBundle.setPadding(48, 48, 48, 48);
            setContentView(missingBundle);
            return;
        }

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new SpaAssetPathHandler(getAssets()))
                .build();

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setUserAgentString(settings.getUserAgentString() + " ZencaAndroid/0.4");
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setSupportZoom(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(
                    WebView view,
                    WebResourceRequest request
            ) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(
                    WebView view,
                    WebResourceRequest request
            ) {
                Uri uri = request.getUrl();
                if (WebNavigationPolicy.isInternalAssetUrl(
                        uri.getScheme(), uri.getHost(), uri.getPath()
                )) {
                    return false;
                }

                if (WebNavigationPolicy.isSmsComposeUri(uri.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_SENDTO, uri));
                    } catch (ActivityNotFoundException ignored) {
                        Toast.makeText(MainActivity.this, "No messaging app is available for this SMS link.", Toast.LENGTH_LONG).show();
                    }
                    return true;
                }

                if (WebNavigationPolicy.isExternalWebUrl(uri.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException ignored) {
                        // Keep the app in place if no browser can handle the link.
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                webPageReady = true;
                syncNativePushStateToWebView();
                syncNativeLocationStateToWebView();
                syncNativeSosRequestToWebView();
                navigateToPendingRoute();
            }
        });

        setContentView(webView);
        webView.loadUrl("https://" + APP_ASSET_HOST + "/");
    }

    @Override
    protected void onStart() {
        super.onStart();
        IntentFilter filter = new IntentFilter(ACTION_NATIVE_FCM_TOKEN_UPDATED);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(tokenReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(tokenReceiver, filter);
        }
        tokenReceiverRegistered = true;
        syncNativePushStateToWebView();
        syncNativeLocationStateToWebView();
    }

    @Override
    protected void onResume() {
        super.onResume();
        String token = getStoredFcmToken();
        if (token != null && !areNotificationsEnabled()) {
            disableNativeNotifications(false);
        }
    }

    @Override
    protected void onPause() {
        sosShortcutDetector.reset();
        super.onPause();
    }

    @Override
    protected void onStop() {
        sosShortcutDetector.reset();
        if (tokenReceiverRegistered) {
            unregisterReceiver(tokenReceiver);
            tokenReceiverRegistered = false;
        }
        super.onStop();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(Menu.NONE, MENU_VOLUME_TEST, Menu.NONE, "Volume-key test");
        menu.add(Menu.NONE, MENU_ENABLE_NATIVE_PUSH, Menu.NONE, "Enable native notifications");
        menu.add(Menu.NONE, MENU_DISABLE_NATIVE_PUSH, Menu.NONE, "Disable native notifications");
        menu.add(Menu.NONE, MENU_SHARE_LOCATION, Menu.NONE, "Share current location");
        menu.add(Menu.NONE, MENU_CLEAR_LOCATION, Menu.NONE, "Clear shared location");
        menu.add(Menu.NONE, MENU_SEND_SOS, Menu.NONE, "Send emergency SOS");
        menu.add(Menu.NONE, MENU_ENABLE_SOS_SHORTCUT, Menu.NONE, "Enable foreground SOS shortcut");
        menu.add(Menu.NONE, MENU_DISABLE_SOS_SHORTCUT, Menu.NONE, "Disable foreground SOS shortcut");
        return true;
    }

    @Override
    public boolean onPrepareOptionsMenu(Menu menu) {
        boolean enabled = getStoredFcmToken() != null;
        MenuItem enableItem = menu.findItem(MENU_ENABLE_NATIVE_PUSH);
        MenuItem disableItem = menu.findItem(MENU_DISABLE_NATIVE_PUSH);
        if (enableItem != null) enableItem.setVisible(!enabled);
        if (disableItem != null) disableItem.setVisible(enabled);
        boolean sosShortcutEnabled = isForegroundSosShortcutEnabled();
        MenuItem enableSosItem = menu.findItem(MENU_ENABLE_SOS_SHORTCUT);
        MenuItem disableSosItem = menu.findItem(MENU_DISABLE_SOS_SHORTCUT);
        if (enableSosItem != null) enableSosItem.setVisible(!sosShortcutEnabled);
        if (disableSosItem != null) disableSosItem.setVisible(sosShortcutEnabled);
        return super.onPrepareOptionsMenu(menu);
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_VOLUME_TEST) {
            startActivity(new Intent(this, SosKeyTestActivity.class));
            return true;
        }
        if (item.getItemId() == MENU_ENABLE_NATIVE_PUSH) {
            enableNativeNotifications();
            return true;
        }
        if (item.getItemId() == MENU_DISABLE_NATIVE_PUSH) {
            disableNativeNotifications(true);
            return true;
        }
        if (item.getItemId() == MENU_SHARE_LOCATION) {
            shareCurrentLocation();
            return true;
        }
        if (item.getItemId() == MENU_CLEAR_LOCATION) {
            clearSharedLocation();
            return true;
        }
        if (item.getItemId() == MENU_SEND_SOS) {
            confirmAndSendSos();
            return true;
        }
        if (item.getItemId() == MENU_ENABLE_SOS_SHORTCUT) {
            confirmEnableForegroundSosShortcut();
            return true;
        }
        if (item.getItemId() == MENU_DISABLE_SOS_SHORTCUT) {
            disableForegroundSosShortcut();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            String[] permissions,
            int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_POST_NOTIFICATIONS) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                requestNativeFcmToken();
            } else {
                Toast.makeText(this, "Notification permission was not granted.", Toast.LENGTH_LONG).show();
            }
            return;
        }

        if (requestCode == REQUEST_LOCATION_PERMISSIONS) {
            if (hasForegroundLocationPermission()) {
                captureCurrentLocation();
            } else {
                Toast.makeText(this, "Location permission was not granted.", Toast.LENGTH_LONG).show();
            }
            return;
        }

        if (requestCode == REQUEST_SOS_LOCATION) {
            if (hasForegroundLocationPermission()) {
                captureSosLocation();
            } else {
                Toast.makeText(this, "Location permission was not granted. No SOS was submitted.", Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        pendingRoute = routeFromIntent(intent);
        navigateToPendingRoute();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN
                && ForegroundSosShortcutPolicy.shouldCountPress(
                        isForegroundSosShortcutEnabled(),
                        event.getKeyCode(),
                        KeyEvent.KEYCODE_VOLUME_DOWN,
                        event.getRepeatCount(),
                        true
                )) {
            boolean completed = sosShortcutDetector.registerPress(SystemClock.elapsedRealtime());
            if (completed) {
                confirmAndSendSos();
            }
        }
        // Always delegate so Android and the focused view retain normal volume handling.
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }


    private boolean isForegroundSosShortcutEnabled() {
        return getSharedPreferences(SOS_PREFS, MODE_PRIVATE)
                .getBoolean(PREF_SOS_SHORTCUT_ENABLED, false);
    }

    private void confirmEnableForegroundSosShortcut() {
        new AlertDialog.Builder(this)
                .setTitle("Enable foreground SOS shortcut?")
                .setMessage("When Zenca is open and visible, four quick Volume Down presses within three seconds will open an SOS confirmation. The volume buttons will keep their normal function. This shortcut does not work when Zenca is in the background, the screen is locked, or the app is force-stopped. It is not a guaranteed emergency feature.")
                .setNegativeButton("Cancel", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Enable", (dialog, which) -> {
                    getSharedPreferences(SOS_PREFS, MODE_PRIVATE)
                            .edit()
                            .putBoolean(PREF_SOS_SHORTCUT_ENABLED, true)
                            .apply();
                    sosShortcutDetector.reset();
                    invalidateOptionsMenu();
                    Toast.makeText(this, "Foreground SOS shortcut enabled.", Toast.LENGTH_LONG).show();
                })
                .show();
    }

    private void disableForegroundSosShortcut() {
        getSharedPreferences(SOS_PREFS, MODE_PRIVATE)
                .edit()
                .putBoolean(PREF_SOS_SHORTCUT_ENABLED, false)
                .apply();
        sosShortcutDetector.reset();
        invalidateOptionsMenu();
        Toast.makeText(this, "Foreground SOS shortcut disabled.", Toast.LENGTH_SHORT).show();
    }

    private void confirmAndSendSos() {
        new AlertDialog.Builder(this)
                .setTitle("Send emergency SOS?")
                .setMessage("Zenca will request a fresh foreground location and submit an emergency alert through your signed-in account. Continue only if you need help. This does not contact emergency services directly.")
                .setNegativeButton("Not now", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Continue", (dialog, which) -> requestSosLocation())
                .show();
    }

    private void requestSosLocation() {
        if (!hasForegroundLocationPermission()) {
            requestPermissions(
                    new String[]{
                            Manifest.permission.ACCESS_COARSE_LOCATION,
                            Manifest.permission.ACCESS_FINE_LOCATION
                    },
                    REQUEST_SOS_LOCATION
            );
            return;
        }
        captureSosLocation();
    }

    private void captureSosLocation() {
        if (!hasForegroundLocationPermission()) return;

        try {
            FusedLocationProviderClient client = LocationServices.getFusedLocationProviderClient(this);
            CancellationTokenSource cancellation = new CancellationTokenSource();
            client.getCurrentLocation(
                    Priority.PRIORITY_HIGH_ACCURACY,
                    cancellation.getToken()
            ).addOnCompleteListener(this, task -> {
                if (!task.isSuccessful()) {
                    Toast.makeText(this, "Could not obtain a current location. No SOS was submitted.", Toast.LENGTH_LONG).show();
                    return;
                }

                Location location = task.getResult();
                long now = System.currentTimeMillis();
                if (location == null || !location.hasAccuracy()
                        || !NativeLocationPolicy.isValid(
                                location.getLatitude(),
                                location.getLongitude(),
                                location.getAccuracy(),
                                location.getTime(),
                                now
                        )) {
                    Toast.makeText(this, "A fresh, accurate location is unavailable. No SOS was submitted.", Toast.LENGTH_LONG).show();
                    return;
                }

                try {
                    JSONObject payload = new JSONObject();
                    payload.put("latitude", location.getLatitude());
                    payload.put("longitude", location.getLongitude());
                    payload.put("accuracyM", location.getAccuracy());
                    payload.put("capturedAt", java.time.Instant.ofEpochMilli(location.getTime()).toString());
                    payload.put("requestId", UUID.randomUUID().toString());
                    pendingSosPayload = payload.toString();

                    if (webView == null) {
                        pendingSosPayload = null;
                        Toast.makeText(this, "Zenca is not ready. No SOS was submitted.", Toast.LENGTH_LONG).show();
                        return;
                    }

                    webPageReady = false;
                    webView.post(() -> webView.loadUrl("https://" + APP_ASSET_HOST + "/"));
                    Toast.makeText(this, "Location captured. Completing your SOS request in Zenca.", Toast.LENGTH_LONG).show();
                } catch (Exception exception) {
                    pendingSosPayload = null;
                    Toast.makeText(this, "Could not prepare the SOS request. No alert was submitted.", Toast.LENGTH_LONG).show();
                }
            });
        } catch (SecurityException exception) {
            Toast.makeText(this, "Location permission is required to send an SOS.", Toast.LENGTH_LONG).show();
        } catch (RuntimeException exception) {
            Toast.makeText(this, "Location services are unavailable. No SOS was submitted.", Toast.LENGTH_LONG).show();
        }
    }

    private void syncNativeSosRequestToWebView() {
        if (webView == null || !webPageReady || pendingSosPayload == null) return;

        String payload = pendingSosPayload;
        pendingSosPayload = null;
        String script = "window.__ZencaNativeSosRequest = " + payload + ";"
                + "window.dispatchEvent(new CustomEvent('zenca-native-sos-request', {"
                + "detail: window.__ZencaNativeSosRequest}));";
        webView.evaluateJavascript(script, null);
    }

    private void shareCurrentLocation() {
        if (getStoredFcmToken() == null) {
            Toast.makeText(
                    this,
                    "Enable native notifications first so this registered device can receive nearby alerts.",
                    Toast.LENGTH_LONG
            ).show();
            return;
        }

        if (!hasForegroundLocationPermission()) {
            requestPermissions(
                    new String[]{
                            Manifest.permission.ACCESS_COARSE_LOCATION,
                            Manifest.permission.ACCESS_FINE_LOCATION
                    },
                    REQUEST_LOCATION_PERMISSIONS
            );
            return;
        }

        captureCurrentLocation();
    }

    private boolean hasForegroundLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void captureCurrentLocation() {
        if (!hasForegroundLocationPermission()) return;

        try {
            FusedLocationProviderClient client = LocationServices.getFusedLocationProviderClient(this);
            CancellationTokenSource cancellation = new CancellationTokenSource();
            client.getCurrentLocation(
                    Priority.PRIORITY_BALANCED_POWER_ACCURACY,
                    cancellation.getToken()
            ).addOnCompleteListener(this, task -> {
                if (!task.isSuccessful()) {
                    Toast.makeText(this, "Could not obtain a location fix. Try again when location is available.", Toast.LENGTH_LONG).show();
                    return;
                }

                Location location = task.getResult();
                if (location == null || !location.hasAccuracy()
                        || !NativeLocationPolicy.isValid(
                                location.getLatitude(),
                                location.getLongitude(),
                                location.getAccuracy(),
                                location.getTime(),
                                System.currentTimeMillis()
                        )) {
                    Toast.makeText(this, "The location fix is unavailable, too old or too imprecise. Try again.", Toast.LENGTH_LONG).show();
                    return;
                }

                pendingLocationFix = location;
                pendingLocationClear = false;
                syncNativeLocationStateToWebView();
                Toast.makeText(this, "One-time location fix ready to share.", Toast.LENGTH_SHORT).show();
            });
        } catch (SecurityException exception) {
            Toast.makeText(this, "Location permission is required to share a location.", Toast.LENGTH_LONG).show();
        } catch (RuntimeException exception) {
            Toast.makeText(this, "Location services are unavailable on this device.", Toast.LENGTH_LONG).show();
        }
    }

    private void clearSharedLocation() {
        pendingLocationFix = null;
        pendingLocationClear = true;
        syncNativeLocationStateToWebView();
        Toast.makeText(this, "Requesting removal of the previously shared location.", Toast.LENGTH_SHORT).show();
    }

    private void syncNativeLocationStateToWebView() {
        if (webView == null || !webPageReady) return;

        if (pendingLocationClear) {
            webView.evaluateJavascript(
                    "window.__ZencaNativeLocationFix = null;"
                            + "window.__ZencaNativeLocationClearPending = true;"
                            + "window.dispatchEvent(new Event('zenca-native-location-clear'));",
                    null
            );
            pendingLocationClear = false;
            return;
        }

        if (pendingLocationFix == null) return;
        Location location = pendingLocationFix;
        pendingLocationFix = null;

        String capturedAt = java.time.Instant.ofEpochMilli(location.getTime()).toString();
        String payload = "{"
                + "\"latitude\":" + Double.toString(location.getLatitude()) + ","
                + "\"longitude\":" + Double.toString(location.getLongitude()) + ","
                + "\"accuracyM\":" + Float.toString(location.getAccuracy()) + ","
                + "\"capturedAt\":" + JSONObject.quote(capturedAt)
                + "}";
        String script = "window.__ZencaNativeLocationClearPending = false;"
                + "window.__ZencaNativeLocationFix = " + payload + ";"
                + "window.dispatchEvent(new CustomEvent('zenca-native-location', {"
                + "detail: window.__ZencaNativeLocationFix}));";
        webView.evaluateJavascript(script, null);
    }

    private void enableNativeNotifications() {
        if (!isFirebaseConfigured()) {
            Toast.makeText(
                    this,
                    "Native Firebase is not configured. Add google-services.json to the Android app module.",
                    Toast.LENGTH_LONG
            ).show();
            return;
        }

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQUEST_POST_NOTIFICATIONS
            );
            return;
        }

        if (!areNotificationsEnabled()) {
            Toast.makeText(
                    this,
                    "Allow notifications for Zenca in Android settings, then try again.",
                    Toast.LENGTH_LONG
            ).show();
            return;
        }

        requestNativeFcmToken();
    }

    private void requestNativeFcmToken() {
        try {
            FirebaseMessaging messaging = FirebaseMessaging.getInstance();
            messaging.setAutoInitEnabled(true);
            messaging.getToken().addOnCompleteListener(this, task -> {
                if (!task.isSuccessful() || task.getResult() == null) {
                    Toast.makeText(
                            this,
                            "Could not obtain a native push token. Check Firebase configuration and network access.",
                            Toast.LENGTH_LONG
                    ).show();
                    return;
                }

                String token = task.getResult();
                saveFcmToken(token);
                getSharedPreferences(PUSH_PREFS, MODE_PRIVATE)
                        .edit()
                        .putBoolean(PREF_DISABLE_PENDING, false)
                        .apply();
                syncNativePushStateToWebView();
                invalidateOptionsMenu();
                Toast.makeText(this, "Native notifications are enabled on this device.", Toast.LENGTH_SHORT).show();
            });
        } catch (IllegalStateException exception) {
            Toast.makeText(this, "Firebase is not initialized for this Android app.", Toast.LENGTH_LONG).show();
        }
    }

    private void disableNativeNotifications(boolean showToast) {
        if (isFirebaseConfigured()) {
            try {
                FirebaseMessaging messaging = FirebaseMessaging.getInstance();
                messaging.setAutoInitEnabled(false);
                messaging.deleteToken().addOnCompleteListener(this, task -> {
                    finishDisablingNativeNotifications(showToast);
                });
                return;
            } catch (IllegalStateException ignored) {
                // Continue with server-side token revocation even if Firebase is unavailable.
            }
        }
        finishDisablingNativeNotifications(showToast);
    }

    private void finishDisablingNativeNotifications(boolean showToast) {
        getSharedPreferences(PUSH_PREFS, MODE_PRIVATE)
                .edit()
                .remove(PREF_FCM_TOKEN)
                .putBoolean(PREF_DISABLE_PENDING, true)
                .apply();

        syncNativePushStateToWebView();
        invalidateOptionsMenu();
        if (showToast) {
            Toast.makeText(this, "Native notifications have been disabled for this device.", Toast.LENGTH_SHORT).show();
        }
    }

    private boolean isFirebaseConfigured() {
        try {
            return !FirebaseApp.getApps(this).isEmpty();
        } catch (RuntimeException exception) {
            return false;
        }
    }

    private boolean areNotificationsEnabled() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        return manager == null || manager.areNotificationsEnabled();
    }

    private void saveFcmToken(String token) {
        getSharedPreferences(PUSH_PREFS, MODE_PRIVATE)
                .edit()
                .putString(PREF_FCM_TOKEN, token)
                .apply();
    }

    private String getStoredFcmToken() {
        return getSharedPreferences(PUSH_PREFS, MODE_PRIVATE)
                .getString(PREF_FCM_TOKEN, null);
    }

    private void syncNativePushStateToWebView() {
        if (webView == null || !webPageReady) return;

        SharedPreferences preferences = getSharedPreferences(PUSH_PREFS, MODE_PRIVATE);
        if (preferences.getBoolean(PREF_DISABLE_PENDING, false)) {
            webView.evaluateJavascript(
                    "window.__ZencaNativeFcmToken = null;"
                            + "window.__ZencaNativeFcmDisabled = true;"
                            + "window.dispatchEvent(new Event('zenca-native-fcm-disabled'));",
                    null
            );
            preferences.edit().putBoolean(PREF_DISABLE_PENDING, false).apply();
            return;
        }

        String token = preferences.getString(PREF_FCM_TOKEN, null);
        if (token != null && areNotificationsEnabled()) {
            injectNativeFcmToken(token);
        }
    }

    private void injectNativeFcmToken(String token) {
        if (webView == null || !webPageReady || token == null || token.isEmpty()) return;
        String quotedToken = JSONObject.quote(token);
        String script = "window.__ZencaNativeFcmDisabled = false;"
                + "window.__ZencaNativeFcmToken = " + quotedToken + ";"
                + "window.dispatchEvent(new CustomEvent('zenca-native-fcm-token', {"
                + "detail: { token: window.__ZencaNativeFcmToken }}));";
        webView.evaluateJavascript(script, null);
    }

    private void navigateToPendingRoute() {
        if (webView == null || !webPageReady || pendingRoute == null) return;
        String route = pendingRoute;
        pendingRoute = null;
        webView.post(() -> webView.loadUrl("https://" + APP_ASSET_HOST + route));
    }

    private String routeFromIntent(Intent intent) {
        if (intent == null) return null;
        String route = intent.getStringExtra(ZencaMessagingService.EXTRA_ROUTE);
        return route == null ? null : NotificationRoutePolicy.safeRoute(route);
    }

    private boolean hasBundledWebApp() {
        try (InputStream ignored = getAssets().open("index.html")) {
            return true;
        } catch (IOException exception) {
            return false;
        }
    }

    /**
     * Serves the bundled Vite build from a secure local HTTPS origin and
     * falls back to index.html for client-side React Router routes.
     */
    private static final class SpaAssetPathHandler
            implements WebViewAssetLoader.PathHandler {
        private final android.content.res.AssetManager assets;

        private SpaAssetPathHandler(android.content.res.AssetManager assets) {
            this.assets = assets;
        }

        @Override
        public WebResourceResponse handle(String path) {
            if (path == null || path.contains("\\")) {
                return null;
            }

            String normalizedPath = path.startsWith("/") ? path.substring(1) : path;
            normalizedPath = Uri.decode(normalizedPath);
            if (normalizedPath.contains("..") || normalizedPath.startsWith("/")) {
                return null;
            }

            String assetPath = normalizedPath.isEmpty() ? "index.html" : normalizedPath;
            try {
                return responseFor(assetPath);
            } catch (IOException missingAsset) {
                if (assetPath.contains(".")) {
                    return null;
                }
                try {
                    return responseFor("index.html");
                } catch (IOException missingIndex) {
                    return null;
                }
            }
        }

        private WebResourceResponse responseFor(String assetPath) throws IOException {
            InputStream stream = assets.open(assetPath);
            String mime = mimeType(assetPath);
            String encoding = mime.startsWith("text/") || mime.contains("javascript")
                    || mime.contains("json") || mime.contains("svg") ? "UTF-8" : null;
            return new WebResourceResponse(mime, encoding, stream);
        }

        private String mimeType(String path) {
            String lower = path.toLowerCase(Locale.ROOT);
            if (lower.endsWith(".html")) return "text/html";
            if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
            if (lower.endsWith(".css")) return "text/css";
            if (lower.endsWith(".json") || lower.endsWith(".map")) return "application/json";
            if (lower.endsWith(".svg")) return "image/svg+xml";
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".webp")) return "image/webp";
            if (lower.endsWith(".ico")) return "image/x-icon";
            if (lower.endsWith(".woff2")) return "font/woff2";
            if (lower.endsWith(".woff")) return "font/woff";
            if (lower.endsWith(".ttf")) return "font/ttf";
            if (lower.endsWith(".txt")) return "text/plain";
            return "application/octet-stream";
        }
    }
}
