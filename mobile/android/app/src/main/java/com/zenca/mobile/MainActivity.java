package com.zenca.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.Menu;
import android.view.MenuItem;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;

import androidx.webkit.WebViewAssetLoader;

import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final int MENU_VOLUME_TEST = 101;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
        settings.setUserAgentString(settings.getUserAgentString() + " ZencaAndroid/0.2");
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

                if (WebNavigationPolicy.isExternalWebUrl(uri.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException ignored) {
                        // Keep the app in place if no browser can handle the link.
                    }
                }
                return true;
            }
        });

        setContentView(webView);
        webView.loadUrl("https://" + APP_ASSET_HOST + "/");
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(Menu.NONE, MENU_VOLUME_TEST, Menu.NONE, "Volume-key test");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == MENU_VOLUME_TEST) {
            startActivity(new Intent(this, SosKeyTestActivity.class));
            return true;
        }
        return super.onOptionsItemSelected(item);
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
