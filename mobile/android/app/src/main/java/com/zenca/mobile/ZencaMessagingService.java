package com.zenca.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public final class ZencaMessagingService extends FirebaseMessagingService {
    public static final String EXTRA_ROUTE = "zenca_notification_route";

    private static final String PUSH_PREFS = "zenca_native_push";
    private static final String PREF_FCM_TOKEN = "fcm_token";
    private static final String CHANNEL_ID = "zenca_emergency_updates";

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        if (token == null || token.isEmpty()) return;

        getSharedPreferences(PUSH_PREFS, MODE_PRIVATE)
                .edit()
                .putString(PREF_FCM_TOKEN, token)
                .apply();

        Intent update = new Intent(MainActivity.ACTION_NATIVE_FCM_TOKEN_UPDATED);
        update.setPackage(getPackageName());
        update.putExtra("token", token);
        sendBroadcast(update);
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        super.onMessageReceived(message);

        if (!notificationsAllowed()) return;

        Map<String, String> data = message.getData();
        RemoteMessage.Notification notification = message.getNotification();

        String title = valueOrDefault(
                data.get("title"),
                notification == null ? null : notification.getTitle(),
                "Zenca emergency update"
        );
        String body = valueOrDefault(
                data.get("body"),
                notification == null ? null : notification.getBody(),
                "Open Zenca to view the latest update."
        );
        String route = NotificationRoutePolicy.safeRoute(data.get("url"));

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        ensureNotificationChannel(manager);

        Intent openApp = new Intent(this, MainActivity.class);
        openApp.putExtra(EXTRA_ROUTE, route);
        openApp.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        String notificationKey = data.get("notification_id");
        int requestCode = notificationKey == null
                ? (int) (System.currentTimeMillis() & 0x7fffffff)
                : notificationKey.hashCode();
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                requestCode,
                openApp,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setShowWhen(true)
                .setContentIntent(contentIntent)
                .setPriority(Notification.PRIORITY_HIGH);

        manager.notify(requestCode, builder.build());
    }

    private boolean notificationsAllowed() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        return manager != null && manager.areNotificationsEnabled();
    }

    private void ensureNotificationChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Zenca emergency updates",
                NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Emergency alerts and trusted responder updates.");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    private String valueOrDefault(String primary, String secondary, String fallback) {
        String value = primary != null && !primary.trim().isEmpty() ? primary : secondary;
        if (value == null || value.trim().isEmpty()) return fallback;
        String normalized = value.trim();
        return normalized.length() > 240 ? normalized.substring(0, 240) : normalized;
    }
}
