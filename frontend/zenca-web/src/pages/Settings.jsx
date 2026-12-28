import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getDeviceUUID } from '../services/device';
import { getEmergencyNumber } from '../services/emergencyNumber';
import { supabase } from '../services/supabase';
import { enablePushNotifications, disablePushNotifications, isPushEnabledOnThisDevice, isFirebaseMessagingConfigured } from '../services/notifications';
import { isNativeAndroid } from '../services/platform';

export default function Settings() {
  const { user, deviceReady, deviceError, deviceRegistering, retryDeviceRegistration, setPassword } = useAuth();
  const nativeAndroid = isNativeAndroid();
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('theme') === 'dark');
  const [deviceId, setDeviceId] = useState('');
  const [emergencyNumber, setEmergencyNumber] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(() => isPushEnabledOnThisDevice());
  const [pushPermission, setPushPermission] = useState(() => isNativeAndroid() ? 'native' : (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  const [pushLoading, setPushLoading] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const [pushError, setPushError] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    let active = true;
    const loadSettings = async () => {
      try {
        const uuid = await getDeviceUUID(user?.id);
        const num = await getEmergencyNumber();
        if (active) {
          setDeviceId(uuid);
          setEmergencyNumber(num);
        }
      } catch (error) {
        console.warn('Could not load device settings:', error);
      }
    };
    if (user?.id) loadSettings();
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const handleEnablePush = async () => {
    setPushLoading(true);
    setPushMessage('');
    setPushError('');
    try {
      const result = await enablePushNotifications();
      setPushEnabled(true);
      setPushPermission('granted');
      setPushMessage(result.locationEnabled
        ? 'Emergency notifications are enabled. Nearby alerts can reach this device while its location remains fresh.'
        : 'Push notifications are enabled. Location was not shared, so nearby broadcast targeting is unavailable on this device.');
    } catch (error) {
      setPushError(error.message || 'Could not enable push notifications.');
      if (typeof Notification !== 'undefined') setPushPermission(Notification.permission);
    } finally {
      setPushLoading(false);
    }
  };

  const handleDisablePush = async () => {
    setPushLoading(true);
    setPushMessage('');
    setPushError('');
    try {
      await disablePushNotifications();
      setPushEnabled(false);
      setPushMessage('Zenca will no longer send push notifications to this device. Browser permission itself remains under your browser settings.');
    } catch (error) {
      setPushError(error.message || 'Could not disable push notifications.');
    } finally {
      setPushLoading(false);
    }
  };

  const handleSetPassword = async (event) => {
    event.preventDefault();
    setPasswordError('');
    setPasswordMessage('');
    if (newPassword.length < 10) {
      setPasswordError('Use a password with at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }
    setPasswordLoading(true);
    try {
      await setPassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('Your password has been updated.');
    } catch (error) {
      setPasswordError(error.message || 'Could not update password.');
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteError('');
    if (deleteConfirmation !== 'DELETE_MY_ACCOUNT') {
      setDeleteError('Type DELETE_MY_ACCOUNT exactly to confirm.');
      return;
    }
    setDeleteLoading(true);
    try {
      if (!user?.is_anonymous && (!user?.email || !deletePassword)) {
        throw new Error('Enter your account password to reauthenticate before deletion.');
      }

      const { data, error } = await supabase.functions.invoke('delete-account', {
        body: {
          confirmation: 'DELETE_MY_ACCOUNT',
          ...(!user?.is_anonymous ? { password: deletePassword } : {}),
        },
      });
      if (error) {
        let serverMessage = '';
        const errorContext = error?.context;
        if (errorContext) {
          try {
            const responseBody = await errorContext.clone().json();
            serverMessage = typeof responseBody?.error === 'string' ? responseBody.error : '';
          } catch {
            serverMessage = '';
          }
        }
        throw new Error(serverMessage || error.message || 'Account deletion could not be completed.');
      }
      if (data?.success !== true) {
        throw new Error(data?.error || 'Account deletion could not be completed.');
      }
      localStorage.clear();
      window.location.replace('/');
    } catch (error) {
      setDeleteError(error.message || 'Account deletion could not be completed.');
    } finally {
      setDeleteLoading(false);
    }
  };

  const clearPreferences = () => {
    localStorage.removeItem('theme');
    localStorage.removeItem('alert_radius');
    localStorage.removeItem('notification_sound_enabled');
    setDarkMode(false);
  };

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Settings</h1>

      {!deviceReady && (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950 p-4" role="alert">
          <p className="font-medium text-amber-900 dark:text-amber-200">Device registration needs attention</p>
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">
            {deviceError?.message || 'This device has not finished registering. Server-backed emergency actions may be unavailable.'}
          </p>
          <button
            type="button"
            disabled={deviceRegistering}
            onClick={() => retryDeviceRegistration().catch(() => {})}
            className="mt-3 rounded-md bg-amber-800 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {deviceRegistering ? 'Retrying...' : 'Retry registration'}
          </button>
        </div>
      )}

      <div className="mt-4 bg-white dark:bg-gray-800 p-4 rounded-lg shadow space-y-4">
        <div className="flex justify-between items-center">
          <span className="text-gray-700 dark:text-gray-300">Dark Mode</span>
          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            className="px-4 py-2 bg-gray-200 dark:bg-gray-700 rounded-md"
            aria-label={darkMode ? 'Disable dark mode' : 'Enable dark mode'}
          >
            {darkMode ? '🌙' : '☀️'}
          </button>
        </div>

        <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-2">
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-white">Emergency notifications</h2>
            <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
              Receive emergency alerts, guardian assignments and secure chat updates on this device.
            </p>
          </div>
          {nativeAndroid ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Native notifications are managed from the Android app menu. Choose Enable native notifications to grant permission and register this device, or Disable native notifications to revoke its push token. Browser service-worker push remains disabled. Use the Android menu to share a one-time foreground location or clear the previously shared location. Location permission is requested only when you choose Share current location; Zenca does not request background location or track in the background.
            </p>
          ) : (
            <>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Browser permission: {pushPermission}. Location access is optional. If granted, Zenca refreshes this device's location while the app is open to select nearby alerts; your precise location is not shown to other citizens.
              </p>
              {!isFirebaseMessagingConfigured() && (
                <p className="text-sm text-amber-700 dark:text-amber-300">
                  Push delivery is not configured for this deployment yet.
                </p>
              )}
              {pushEnabled ? (
                <button
                  type="button"
                  onClick={handleDisablePush}
                  disabled={pushLoading}
                  className="rounded-md bg-gray-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {pushLoading ? 'Updating...' : 'Disable on this device'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleEnablePush}
                  disabled={pushLoading || !isFirebaseMessagingConfigured() || pushPermission === 'unsupported'}
                  className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {pushLoading ? 'Enabling...' : 'Enable emergency notifications'}
                </button>
              )}
            </>
          )}
          {pushMessage && <p role="status" className="text-sm text-green-700 dark:text-green-400">{pushMessage}</p>}
          {pushError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{pushError}</p>}
          {pushPermission === 'denied' && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Notifications are blocked by the browser. Change this site's notification permission in your browser settings, then return here.
            </p>
          )}
        </div>

        <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-1">
          <h2 className="font-semibold text-gray-900 dark:text-white">Account</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {user?.is_anonymous ? 'Guest session' : user?.email || 'Signed-in account'}
          </p>
          {user?.is_anonymous ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Guest sessions cannot be recovered after sign-out or clearing browser data. <Link to="/signup" className="font-medium text-primary underline">Secure this account with an email</Link>.
            </p>
          ) : (
            <form onSubmit={handleSetPassword} className="space-y-2">
              <label htmlFor="new-password" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Set or change password</label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 10 characters"
                className="block w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 dark:bg-gray-700 dark:text-white"
              />
              <input
                type="password"
                autoComplete="new-password"
                minLength={10}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="block w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 dark:bg-gray-700 dark:text-white"
              />
              <button type="submit" disabled={passwordLoading} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {passwordLoading ? 'Saving...' : 'Save password'}
              </button>
              {passwordMessage && <p role="status" className="text-sm text-green-700 dark:text-green-400">{passwordMessage}</p>}
              {passwordError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{passwordError}</p>}
            </form>
          )}
        </div>

        <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-1">
          <p className="text-sm text-gray-500 dark:text-gray-400">App Version: 1.0.0</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Device UUID: <span className="font-mono text-xs">{deviceId}</span></p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Emergency Number: <span className="font-bold text-primary">{emergencyNumber}</span></p>
        </div>

        <div className="border-t border-red-200 dark:border-red-900 pt-4 space-y-2">
          <h2 className="font-semibold text-red-700 dark:text-red-300">Delete account and personal data</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            This permanently removes your Zenca account, alerts, messages, trusted contacts, device registrations and other personal records. Active alerts, guardian assignments or an active staff role must be resolved first. This action cannot be undone.
          </p>
          {!deleteDialogOpen ? (
            <button type="button" onClick={() => setDeleteDialogOpen(true)} className="rounded-md border border-red-600 px-3 py-2 text-sm font-medium text-red-700 dark:text-red-300">
              Delete my account
            </button>
          ) : (
            <div className="rounded-md border border-red-300 dark:border-red-800 p-3 space-y-3" role="group" aria-label="Confirm account deletion">
              {!user?.is_anonymous && (
                <div>
                  <label htmlFor="delete-account-password" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Re-enter your account password</label>
                  <input id="delete-account-password" type="password" autoComplete="current-password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} className="mt-1 block w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 dark:bg-gray-700 dark:text-white" />
                </div>
              )}
              <div>
                <label htmlFor="delete-account-confirmation" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Type DELETE_MY_ACCOUNT to confirm</label>
                <input id="delete-account-confirmation" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" className="mt-1 block w-full rounded-md border border-gray-300 dark:border-gray-600 p-2 dark:bg-gray-700 dark:text-white" />
              </div>
              {deleteError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{deleteError}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={handleDeleteAccount} disabled={deleteLoading || deleteConfirmation !== 'DELETE_MY_ACCOUNT' || (!user?.is_anonymous && !deletePassword)} className="rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
                  {deleteLoading ? 'Deleting account...' : 'Permanently delete account'}
                </button>
                <button type="button" onClick={() => { setDeleteDialogOpen(false); setDeleteConfirmation(''); setDeletePassword(''); setDeleteError(''); }} disabled={deleteLoading} className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-200">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
          <button type="button" onClick={clearPreferences} className="text-sm text-red-600 hover:text-red-800 font-medium">
            Clear app preferences
          </button>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            This does not clear your signed-in session, device identity or saved emergency records.
          </p>
        </div>
      </div>
    </div>
  );
}
