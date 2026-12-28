import React, { createContext, useContext, useState, useEffect } from 'react';
import { supabase } from '../services/supabase';
import { encryptedStorage } from '../utils/encryptedStorage';
import {
  getDeviceUUID,
  registerCurrentDevice,
  removeDeviceUUIDForUser,
  setDeviceUUIDForUser,
  unregisterCurrentDevice,
  updateCurrentDeviceLocation,
  clearCurrentDeviceLocation,
} from '../services/device';
import { getExistingFcmToken, syncDeviceLocationIfGranted } from '../services/notifications';
import { getDevicePlatform, getNativeFcmToken, isNativeFcmDisabled } from '../services/platform';

const AuthContext = createContext();
const NATIVE_PUSH_DISABLE_PENDING_KEY = 'zenca:native-push-disable-pending';
const NATIVE_LOCATION_CLEAR_PENDING_KEY = 'zenca:native-location-clear-pending';
const nativeLocationClearKey = (userId) => `${NATIVE_LOCATION_CLEAR_PENDING_KEY}:${userId}`;
let lastRegisteredNativeToken = null;
let nativeRegistrationPromise = null;
let nativePushDisableInFlight = false;
let nativeLocationOperationQueue = Promise.resolve();

const queueNativeLocationOperation = (operation) => {
  const next = nativeLocationOperationQueue.then(operation, operation);
  nativeLocationOperationQueue = next.catch(() => {});
  return next;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [deviceReady, setDeviceReady] = useState(false);
  const [deviceError, setDeviceError] = useState(null);
  const [deviceRegistering, setDeviceRegistering] = useState(false);

  const registerDeviceWithExistingPush = async () => {
    const platform = getDevicePlatform();
    if (platform === 'android' && nativeRegistrationPromise) {
      return nativeRegistrationPromise;
    }

    const registration = (async () => {
      let fcmToken = null;

      // Android WebView uses native FCM; browser service-worker push stays web-only.
      if (platform === 'android') {
        fcmToken = getNativeFcmToken();
      } else {
        try {
          fcmToken = await getExistingFcmToken();
        } catch (error) {
          console.warn('Existing push registration could not be refreshed:', error.message);
        }
      }

      const result = await registerCurrentDevice({ fcmToken, platform });
      if (platform === 'android' && fcmToken) {
        lastRegisteredNativeToken = fcmToken;
      }
      if (fcmToken && platform === 'web') {
        await syncDeviceLocationIfGranted().catch((error) => {
          console.warn('Device location refresh is pending:', error.message);
        });
      }
      return result;
    })();

    if (platform === 'android') nativeRegistrationPromise = registration;
    try {
      return await registration;
    } finally {
      if (platform === 'android' && nativeRegistrationPromise === registration) {
        nativeRegistrationPromise = null;
      }
    }
  };

  useEffect(() => {
    let mounted = true;

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setUser(session?.user || null);
      if (!session) setDeviceReady(false);
    });

    const initializeAuth = async () => {
      try {
        // Keep the existing local-data migration, but never use its static
        // browser-side key as a security boundary for account credentials.
        try {
          await encryptedStorage.migrate();
        } catch (error) {
          console.warn('Legacy local-data migration could not be completed:', error);
        }

        let { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;

        if (!sessionData.session) {
          const anonymousResult = await supabase.auth.signInAnonymously();
          if (anonymousResult.error) throw anonymousResult.error;
          sessionData = { session: anonymousResult.data.session };
        }

        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError || !userData.user) throw userError || new Error('No authenticated user is available.');

        if (mounted) setUser(userData.user);

        try {
          await registerDeviceWithExistingPush();
          if (mounted) {
            setDeviceReady(true);
            setDeviceError(null);
          }
        } catch (error) {
          console.error('Device registration is pending:', error);
          if (mounted) {
            setDeviceReady(false);
            setDeviceError(error);
          }
        }
      } catch (error) {
        console.error('Failed to initialize Zenca session:', error);
        if (mounted) setAuthError(error);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    initializeAuth();

    return () => {
      mounted = false;
      subscription?.subscription?.unsubscribe();
    };
  }, []);

  const retryDeviceRegistration = async () => {
    setDeviceRegistering(true);
    setDeviceError(null);
    try {
      const result = await registerDeviceWithExistingPush();
      setDeviceReady(true);
      return result;
    } catch (error) {
      setDeviceReady(false);
      setDeviceError(error);
      throw error;
    } finally {
      setDeviceRegistering(false);
    }
  };

  useEffect(() => {
    if (!user?.id || loading || !deviceReady || getDevicePlatform() !== 'android') return undefined;
    let active = true;

    const disableNativePush = async () => {
      if (nativePushDisableInFlight) return;
      nativePushDisableInFlight = true;
      localStorage.setItem(NATIVE_PUSH_DISABLE_PENDING_KEY, 'true');
      try {
        await unregisterCurrentDevice('disable_push');
        localStorage.removeItem(NATIVE_PUSH_DISABLE_PENDING_KEY);
        lastRegisteredNativeToken = null;
        if (active) setDeviceError(null);
      } catch (error) {
        if (active) {
          setDeviceReady(false);
          setDeviceError(error);
        }
      } finally {
        nativePushDisableInFlight = false;
      }
    };

    const syncNativeToken = async () => {
      const token = getNativeFcmToken();
      if (!token || token === lastRegisteredNativeToken) return;
      try {
        await retryDeviceRegistration();
      } catch (error) {
        console.warn('Native push token registration needs retry:', error);
      }
    };

    const syncNativeLocation = async () => {
      const fix = globalThis.__ZencaNativeLocationFix;
      if (!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return;
      const fixUserId = globalThis.__ZencaNativeLocationFixUserId;
      if (fixUserId && fixUserId !== user.id) {
        globalThis.__ZencaNativeLocationFix = null;
        globalThis.__ZencaNativeLocationFixUserId = null;
        return;
      }
      if (!fixUserId) globalThis.__ZencaNativeLocationFixUserId = user.id;

      // Without an active native FCM registration the latest fix remains local
      // for an SOS request; there is no notification-device row to update.
      if (!getNativeFcmToken()) return;

      const capturedAtMs = Date.parse(fix.capturedAt);
      const now = Date.now();
      if (!Number.isFinite(capturedAtMs)
        || capturedAtMs < now - 15 * 60 * 1000
        || capturedAtMs > now + 5 * 60 * 1000) {
        if (active) setDeviceError(new Error('The location fix is stale. Request a fresh location and try again.'));
        return;
      }

      try {
        await queueNativeLocationOperation(async () => {
          if (globalThis.__ZencaNativeLocationFix !== fix) return;
          await updateCurrentDeviceLocation(fix.latitude, fix.longitude, {
            accuracyM: fix.accuracyM,
            capturedAt: fix.capturedAt,
            userId: user.id,
          });
          if (globalThis.__ZencaNativeLocationFix === fix) {
            globalThis.__ZencaNativeLocationFix = null;
            globalThis.__ZencaNativeLocationFixUserId = null;
          }
          if (active) setDeviceError(null);
        });
      } catch (error) {
        if (active) setDeviceError(error);
        console.warn('Native foreground location update needs retry:', error);
      }
    };

    const clearNativeLocation = async () => {
      const pendingKey = nativeLocationClearKey(user.id);
      const pendingUserId = globalThis.__ZencaNativeLocationClearUserId;
      if (pendingUserId && pendingUserId !== user.id) return;
      if (!pendingUserId) globalThis.__ZencaNativeLocationClearUserId = user.id;
      localStorage.setItem(pendingKey, 'true');
      try {
        await queueNativeLocationOperation(async () => {
          await clearCurrentDeviceLocation(user.id);
          if (globalThis.__ZencaNativeLocationClearUserId === user.id) {
            globalThis.__ZencaNativeLocationClearPending = false;
            globalThis.__ZencaNativeLocationClearUserId = null;
          }
          globalThis.__ZencaLastNativeLocation = null;
          globalThis.__ZencaNativeLocationFix = null;
          localStorage.removeItem(pendingKey);
          window.dispatchEvent(new Event('zenca-native-location-reset'));
          if (active) setDeviceError(null);
        });
      } catch (error) {
        if (active) setDeviceError(error);
        console.warn('Native location clear needs retry:', error);
      }
    };

    const handleNativeLocation = () => {
      globalThis.__ZencaNativeLocationClearPending = false;
      globalThis.__ZencaNativeLocationClearUserId = null;
      localStorage.removeItem(nativeLocationClearKey(user.id));
      globalThis.__ZencaNativeLocationFixUserId = user.id;
      syncNativeLocation();
    };
    const handleNativeLocationClear = () => {
      globalThis.__ZencaNativeLocationFix = null;
      globalThis.__ZencaNativeLocationFixUserId = null;
      globalThis.__ZencaNativeLocationClearPending = true;
      globalThis.__ZencaNativeLocationClearUserId = user.id;
      clearNativeLocation();
    };

    const handleTokenUpdate = async () => {
      localStorage.removeItem(NATIVE_PUSH_DISABLE_PENDING_KEY);
      await syncNativeToken();
      syncNativeLocation();
    };
    const handlePushDisabled = () => {
      globalThis.__ZencaNativeFcmToken = null;
      globalThis.__ZencaNativeFcmDisabled = true;
      disableNativePush();
    };

    window.addEventListener('zenca-native-fcm-token', handleTokenUpdate);
    window.addEventListener('zenca-native-fcm-disabled', handlePushDisabled);
    window.addEventListener('zenca-native-location', handleNativeLocation);
    window.addEventListener('zenca-native-location-clear', handleNativeLocationClear);

    if (isNativeFcmDisabled() || localStorage.getItem(NATIVE_PUSH_DISABLE_PENDING_KEY) === 'true') {
      disableNativePush();
    } else {
      syncNativeToken();
    }

    const pendingClearUserId = globalThis.__ZencaNativeLocationClearUserId;
    const hasCurrentUserClearPending = localStorage.getItem(nativeLocationClearKey(user.id)) === 'true';
    if (globalThis.__ZencaNativeLocationClearPending === true
      && (!pendingClearUserId || pendingClearUserId === user.id)) {
      if (!pendingClearUserId) globalThis.__ZencaNativeLocationClearUserId = user.id;
      clearNativeLocation();
    } else if (hasCurrentUserClearPending) {
      globalThis.__ZencaNativeLocationClearPending = true;
      globalThis.__ZencaNativeLocationClearUserId = user.id;
      clearNativeLocation();
    } else {
      if (globalThis.__ZencaNativeLocationClearPending === true && pendingClearUserId !== user.id) {
        globalThis.__ZencaNativeLocationClearPending = false;
        globalThis.__ZencaNativeLocationClearUserId = null;
      }
      syncNativeLocation();
    }

    return () => {
      active = false;
      window.removeEventListener('zenca-native-fcm-token', handleTokenUpdate);
      window.removeEventListener('zenca-native-fcm-disabled', handlePushDisabled);
      window.removeEventListener('zenca-native-location', handleNativeLocation);
      window.removeEventListener('zenca-native-location-clear', handleNativeLocationClear);
    };
  }, [user?.id, loading, deviceReady]);

  const login = async (email, password) => {
    setAuthError(null);

    const { data: previousSessionData, error: previousSessionError } = await supabase.auth.getSession();
    if (previousSessionError) throw previousSessionError;

    const guestSession = previousSessionData.session;
    const guestUser = guestSession?.user?.is_anonymous ? guestSession.user : null;
    let guestDeviceUuid = null;

    if (guestUser) {
      try {
        guestDeviceUuid = await getDeviceUUID(guestUser.id);
      } catch (error) {
        setAuthError(error);
        throw new Error('The guest device could not be verified. Your current session has not been changed.');
      }
    }

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(error);
      throw error;
    }

    if (guestUser && guestSession?.access_token && guestDeviceUuid) {
      let previousTargetDeviceUuid = null;
      try {
        // Preserve the destination account's existing installation key so a
        // rejected transfer can restore both sessions and local identity state.
        previousTargetDeviceUuid = await getDeviceUUID(data.user.id);
        setDeviceUUIDForUser(data.user.id, guestDeviceUuid);
        const { data: mergeData, error: mergeError } = await supabase.functions.invoke(
          'merge-anonymous-account',
          { body: { guest_access_token: guestSession.access_token } }
        );
        if (mergeError || mergeData?.success !== true) {
          throw mergeError || new Error(mergeData?.error || 'Guest data transfer was not confirmed.');
        }
      } catch (error) {
        if (previousTargetDeviceUuid) {
          setDeviceUUIDForUser(data.user.id, previousTargetDeviceUuid);
        } else {
          removeDeviceUUIDForUser(data.user.id);
        }
        const { error: restoreError } = await supabase.auth.setSession({
          access_token: guestSession.access_token,
          refresh_token: guestSession.refresh_token,
        });
        if (restoreError) {
          console.error('Could not restore the original guest session:', restoreError);
          setAuthError(restoreError);
          throw new Error('Account transfer failed and the previous guest session could not be restored. Do not clear browser data; contact support.');
        }
        setUser(guestUser);
        setAuthError(error);
        try {
          await registerDeviceWithExistingPush();
          setDeviceReady(true);
          setDeviceError(null);
        } catch (registrationError) {
          setDeviceReady(false);
          setDeviceError(registrationError);
        }
        throw new Error('We could not safely transfer your guest data. Your original guest session has been restored; nothing was deleted.');
      }
    }

    setUser({ ...data.user });
    try {
      await retryDeviceRegistration();
    } catch (error) {
      console.warn('Signed-in account is active, but device registration needs retry:', error);
    }
    return data;
  };

  const signup = async (email, password) => {
    setAuthError(null);
    const { data: currentData, error: currentError } = await supabase.auth.getUser();
    if (currentError || !currentData.user) throw currentError || new Error('An active guest session is required.');
    if (currentData.user.is_anonymous !== true) {
      throw new Error('You already have a permanent account. Use Settings to update your password.');
    }

    // updateUser links an email to the existing anonymous user ID. signUp()
    // would create a second identity and strand the guest's existing records.
    const { data: emailData, error: emailError } = await supabase.auth.updateUser({ email });
    if (emailError) {
      setAuthError(emailError);
      throw emailError;
    }

    setUser(emailData.user);
    if (emailData.user?.is_anonymous === true) {
      return { user: emailData.user, confirmationRequired: true };
    }

    const { data: passwordData, error: passwordError } = await supabase.auth.updateUser({ password });
    if (passwordError) {
      setAuthError(passwordError);
      throw passwordError;
    }
    setUser(passwordData.user);
    return { user: passwordData.user, confirmationRequired: false };
  };

  const setPassword = async (password) => {
    setAuthError(null);
    const { data: currentData, error: currentError } = await supabase.auth.getUser();
    if (currentError || !currentData.user || currentData.user.is_anonymous === true) {
      throw currentError || new Error('Confirm your email before setting a password.');
    }
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) {
      setAuthError(error);
      throw error;
    }
    setUser(data.user);
    return data.user;
  };

  const logout = async () => {
    const { data, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (data.user?.is_anonymous === true) {
      throw new Error('Secure your guest account with an email before signing out. Guest sessions cannot be recovered after sign-out.');
    }

    // Revoke this installation before signing out so its push token cannot
    // continue receiving alerts intended for the previous account.
    await unregisterCurrentDevice('revoke_device', data.user.id);
    globalThis.__ZencaNativeLocationFix = null;
    globalThis.__ZencaLastNativeLocation = null;
    globalThis.__ZencaNativeLocationFixUserId = null;
    globalThis.__ZencaNativeSosPending = false;
    window.dispatchEvent(new Event('zenca-native-location-reset'));
    window.dispatchEvent(new Event('zenca-native-sos-cancel'));

    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setUser(null);
    setDeviceReady(false);

    // Return the app to its guest-first mode after a permanent account signs out.
    const { data: anonymousData, error: anonymousError } = await supabase.auth.signInAnonymously();
    if (anonymousError || !anonymousData.user) {
      setAuthError(anonymousError || new Error('Could not start a new guest session.'));
      throw new Error('You are signed out, but guest mode could not be started. Please sign in again.');
    }
    setUser(anonymousData.user);
    try {
      await retryDeviceRegistration();
    } catch (registrationError) {
      console.warn('New guest session device registration needs retry:', registrationError);
    }
  };

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      authError,
      deviceReady,
      deviceError,
      deviceRegistering,
      retryDeviceRegistration,
      login,
      signup,
      setPassword,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
