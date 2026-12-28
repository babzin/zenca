import { registerCurrentDevice, updateCurrentDeviceLocation, unregisterCurrentDevice } from './device';
import { saveNotification } from './notificationStorage';
import { isNativeAndroid } from './platform';

const PUSH_ENABLED_KEY = 'zenca:push_enabled';
const FIREBASE_VERSION = '13.5.1';
const FIREBASE_APP_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`;
const FIREBASE_MESSAGING_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-messaging.js`;

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
let sdkPromise = null;

export const isFirebaseMessagingConfigured = () => Boolean(
  firebaseConfig.apiKey
  && firebaseConfig.projectId
  && firebaseConfig.messagingSenderId
  && firebaseConfig.appId
  && vapidKey
);

export const isPushEnabledOnThisDevice = () => (
  typeof localStorage !== 'undefined'
  && localStorage.getItem(PUSH_ENABLED_KEY) === 'true'
);

async function getFirebaseMessagingSdk() {
  if (!isFirebaseMessagingConfigured()) {
    throw new Error('Push notifications are not configured for this deployment yet.');
  }
  if (!sdkPromise) {
    sdkPromise = (async () => {
      // Firebase is loaded only when the user enables push or already granted
      // permission. The SDK is served from Google's official versioned CDN.
      const [appSdk, messagingSdk] = await Promise.all([
        import(/* @vite-ignore */ FIREBASE_APP_URL),
        import(/* @vite-ignore */ FIREBASE_MESSAGING_URL),
      ]);
      const supported = await messagingSdk.isSupported();
      if (!supported) throw new Error('This browser does not support Firebase web push notifications.');

      const app = appSdk.getApps().length > 0
        ? appSdk.getApp()
        : appSdk.initializeApp(firebaseConfig);
      return {
        messaging: messagingSdk.getMessaging(app),
        getToken: messagingSdk.getToken,
        deleteToken: messagingSdk.deleteToken,
        onMessage: messagingSdk.onMessage,
      };
    })().catch((error) => {
      sdkPromise = null;
      throw error;
    });
  }
  return sdkPromise;
}

async function getServiceWorkerRegistration() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('This browser does not support service workers.');
  }
  return navigator.serviceWorker.register('/sw.js');
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is not available in this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      () => reject(new Error('Location permission was not granted.')),
      { enableHighAccuracy: false, maximumAge: 15000, timeout: 12000 },
    );
  });
}

export async function enablePushNotifications() {
  if (isNativeAndroid()) {
    throw new Error('Native Android push notifications are not enabled in this build yet.');
  }
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    throw new Error('This browser does not support web push notifications.');
  }
  if (!window.isSecureContext) {
    throw new Error('Push notifications require a secure HTTPS connection.');
  }

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked in your browser settings. Change that permission before enabling Zenca alerts.'
      : 'Notification permission was not granted.');
  }

  const sdk = await getFirebaseMessagingSdk();
  const registration = await getServiceWorkerRegistration();
  const token = await sdk.getToken(sdk.messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });
  if (!token) throw new Error('Firebase did not return a push registration token.');

  let location = null;
  try {
    location = await getCurrentPosition();
  } catch {
    // Push still works without location; nearby broadcast targeting is omitted.
  }

  await registerCurrentDevice({
    fcmToken: token,
    lat: location?.latitude,
    lng: location?.longitude,
    platform: 'web',
  });
  localStorage.setItem(PUSH_ENABLED_KEY, 'true');
  return { enabled: true, locationEnabled: Boolean(location) };
}

export async function getExistingFcmToken() {
  if (isNativeAndroid()) return null;
  if (!isPushEnabledOnThisDevice() || typeof Notification === 'undefined') return null;
  if (Notification.permission !== 'granted') {
    try {
      await unregisterCurrentDevice('disable_push');
    } catch (error) {
      console.warn('Could not deactivate a browser-blocked push token:', error.message);
    }
    localStorage.removeItem(PUSH_ENABLED_KEY);
    return null;
  }
  if (!isFirebaseMessagingConfigured()) return null;

  const sdk = await getFirebaseMessagingSdk();
  const registration = await getServiceWorkerRegistration();
  return sdk.getToken(sdk.messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });
}

export async function disablePushNotifications() {
  // Disable the server token first. If that fails, keep the local setting and
  // token intact so the UI can retry instead of silently leaving an active token.
  await unregisterCurrentDevice('disable_push');
  try {
    if (isFirebaseMessagingConfigured() && 'Notification' in window && Notification.permission === 'granted') {
      const sdk = await getFirebaseMessagingSdk();
      await sdk.deleteToken(sdk.messaging);
    }
  } catch (error) {
    console.warn('Firebase token deletion did not complete:', error);
  }
  localStorage.removeItem(PUSH_ENABLED_KEY);
  return true;
}

export async function subscribeToForegroundNotifications(onNotification) {
  if (!isPushEnabledOnThisDevice()
    || typeof Notification === 'undefined'
    || Notification.permission !== 'granted') {
    return () => {};
  }
  const sdk = await getFirebaseMessagingSdk();
  return sdk.onMessage(sdk.messaging, async (payload) => {
    const data = payload?.data ?? {};
    const notification = {
      notificationId: data.notification_id,
      alertId: data.alert_id,
      eventType: data.event_type,
      title: data.title || 'Zenca Notification',
      body: data.body || 'Open Zenca to view the update.',
      url: data.url || '/',
    };
    await saveNotification(notification);
    onNotification?.(notification);
  });
}

export async function syncDeviceLocationIfGranted() {
  if (!isPushEnabledOnThisDevice()
    || typeof Notification === 'undefined'
    || Notification.permission !== 'granted'
    || !navigator.permissions?.query
    || !navigator.geolocation) {
    return false;
  }
  try {
    const permission = await navigator.permissions.query({ name: 'geolocation' });
    if (permission.state !== 'granted') return false;
    const location = await getCurrentPosition();
    await updateCurrentDeviceLocation(location.latitude, location.longitude);
    return true;
  } catch (error) {
    console.warn('Nearby alert location refresh skipped:', error.message);
    return false;
  }
}

export { PUSH_ENABLED_KEY };
