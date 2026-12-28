import { useState, useEffect } from 'react';
import { getDevicePlatform } from '../services/platform';

export const useLocation = () => {
  const [position, setPosition] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (getDevicePlatform() === 'android') {
      const applyNativeFix = (fix) => {
        if (!fix) return;
        const lat = Number(fix.latitude);
        const lng = Number(fix.longitude);
        const accuracy = Number(fix.accuracyM ?? fix.accuracy);
        const timestamp = typeof fix.capturedAt === 'string'
          ? Date.parse(fix.capturedAt)
          : Number(fix.timestamp);

        if (!Number.isFinite(lat) || lat < -90 || lat > 90
          || !Number.isFinite(lng) || lng < -180 || lng > 180
          || !Number.isFinite(timestamp)) {
          setError('The native location fix is invalid. Share your location again.');
          setLoading(false);
          return;
        }

        setPosition({ lat, lng, accuracy, timestamp });
        setError(null);
        setLoading(false);
      };

      const handleNativeLocation = (event) => {
        applyNativeFix(event.detail || globalThis.__ZencaLastNativeLocation);
      };
      const handleNativeLocationClear = () => {
        setPosition(null);
        setError('No shared location. Choose Share current location from the Android app menu.');
        setLoading(false);
      };
      const handleNativeLocationReset = () => {
        setPosition(null);
        setError('Share current location from the Android app menu before sending an SOS.');
        setLoading(false);
      };

      applyNativeFix(globalThis.__ZencaLastNativeLocation || globalThis.__ZencaNativeLocationFix);
      if (!globalThis.__ZencaLastNativeLocation && !globalThis.__ZencaNativeLocationFix) {
        setError('Choose Share current location from the Android app menu before sending an SOS.');
        setLoading(false);
      }

      window.addEventListener('zenca-native-location', handleNativeLocation);
      window.addEventListener('zenca-native-location-clear', handleNativeLocationClear);
      window.addEventListener('zenca-native-location-reset', handleNativeLocationReset);
      return () => {
        window.removeEventListener('zenca-native-location', handleNativeLocation);
        window.removeEventListener('zenca-native-location-clear', handleNativeLocationClear);
        window.removeEventListener('zenca-native-location-reset', handleNativeLocationReset);
      };
    }

    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser.');
      setLoading(false);
      return undefined;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
        });
        setError(null);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  return { position, error, loading };
};
