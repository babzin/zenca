import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../services/supabase';
import { useAuth } from '../hooks/useAuth';
import {
  getGuardianProfile,
  getGuardianAlerts,
  updateGuardianAvailability,
  updateGuardianLocation,
  acceptGuardianAlert,
  declineGuardianAlert,
  updateGuardianStatus,
} from '../services/guardians';
import ZencaLoader from '../components/ZencaLoader';
import { showToast } from '../utils/toast';

export default function GuardianDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [availability, setAvailability] = useState(false);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [processingAlertId, setProcessingAlertId] = useState(null);

  useEffect(() => {
    let active = true;
    let subscription = null;

    const fetchGuardianData = async () => {
      if (!user?.id || user.is_anonymous === true) {
        if (active) {
          setLoading(false);
          navigate('/citizen', { replace: true });
        }
        return;
      }

      try {
        const guardian = await getGuardianProfile();
        if (!active) return;
        if (!guardian?.is_verified) {
          showToast.error('A verified guardian profile is required.');
          navigate('/citizen', { replace: true });
          return;
        }

        setAvailability(guardian.is_available === true);

        subscription = supabase
          .channel(`guardian-alerts-${user.id}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'guardian_alerts',
              filter: `guardian_user_id=eq.${user.id}`,
            },
            (payload) => {
              if (!active) return;
              setAlerts((previous) => [payload.new, ...previous]);
              showToast.info('New incoming alert.');
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'guardian_alerts',
              filter: `guardian_user_id=eq.${user.id}`,
            },
            (payload) => {
              if (!active) return;
              setAlerts((previous) => previous.map((item) =>
                item.id === payload.new.id ? { ...item, ...payload.new } : item
              ));
            }
          )
          .subscribe();

        const existing = await getGuardianAlerts();
        if (active) setAlerts(existing);
      } catch (error) {
        console.error('Guardian dashboard load failed:', error);
        if (active) showToast.error(error.message || 'Could not load guardian information.');
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchGuardianData();
    return () => {
      active = false;
      if (subscription) supabase.removeChannel(subscription);
    };
  }, [user?.id, user?.is_anonymous, navigate]);

  // Share a fresh GPS point only while the guardian has explicitly opted in.
  // The server clears the last-known point when availability is switched off.
  useEffect(() => {
    if (!availability || !user?.id || !navigator.geolocation) return undefined;

    let lastSentAt = 0;
    let permissionFailureShown = false;
    const handleLocation = (position) => {
      const now = Date.now();
      if (now - lastSentAt < 30000) return;
      lastSentAt = now;
      updateGuardianLocation(position.coords.latitude, position.coords.longitude)
        .catch((error) => console.warn('Guardian location refresh failed:', error.message));
    };

    const handleLocationError = async (error) => {
      console.warn('Guardian GPS update failed:', error.message);
      if (error.code === error.PERMISSION_DENIED && !permissionFailureShown) {
        permissionFailureShown = true;
        try {
          await updateGuardianAvailability(false);
          setAvailability(false);
          showToast.error('Location permission was removed. You have been set offline.');
        } catch (updateError) {
          showToast.error(updateError.message || 'Could not disable guardian availability.');
        }
      }
    };

    const options = { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 };
    const watchId = navigator.geolocation.watchPosition(handleLocation, handleLocationError, options);
    const refreshId = window.setInterval(() => {
      navigator.geolocation.getCurrentPosition(handleLocation, handleLocationError, options);
    }, 60000);
    navigator.geolocation.getCurrentPosition(handleLocation, handleLocationError, options);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(refreshId);
    };
  }, [availability, user?.id]);

  const getCurrentGpsPosition = () => new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('This browser does not support GPS location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      () => reject(new Error('Allow location access to become available for nearby alerts.')),
      { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 },
    );
  });

  const handleAvailabilityToggle = async () => {
    const newStatus = !availability;
    setAvailabilityLoading(true);
    try {
      if (newStatus) {
        const location = await getCurrentGpsPosition();
        await updateGuardianAvailability(true, location);
      } else {
        await updateGuardianAvailability(false);
      }
      setAvailability(newStatus);
      showToast.success(newStatus
        ? 'You are available. Your location will be refreshed while you remain online.'
        : 'You are offline. Your last-known location has been cleared.');
    } catch (error) {
      showToast.error(error.message || 'Could not update availability.');
    } finally {
      setAvailabilityLoading(false);
    }
  };

  const acceptAlert = async (guardianAlertId) => {
    setProcessingAlertId(guardianAlertId);
    try {
      const data = await acceptGuardianAlert(guardianAlertId);
      setAlerts((previous) => previous.map((alert) =>
        alert.id === guardianAlertId ? { ...alert, status: 'accepted' } : alert
      ));
      showToast.success('Alert accepted. Review the incident details and follow your organization’s safety procedures.');
      if (data.alert_id) navigate(`/alert/${data.alert_id}`);
    } catch (error) {
      showToast.error(error.message || 'Could not accept this alert.');
    } finally {
      setProcessingAlertId(null);
    }
  };

  const declineAlert = async (guardianAlertId) => {
    setProcessingAlertId(guardianAlertId);
    try {
      await declineGuardianAlert(guardianAlertId);
      setAlerts((previous) => previous.map((alert) =>
        alert.id === guardianAlertId ? { ...alert, status: 'declined' } : alert
      ));
      showToast.success('Alert declined.');
    } catch (error) {
      showToast.error(error.message || 'Could not decline this alert.');
    } finally {
      setProcessingAlertId(null);
    }
  };

  const updateStatus = async (guardianAlertId, status) => {
    setProcessingAlertId(guardianAlertId);
    try {
      await updateGuardianStatus(guardianAlertId, status);
      setAlerts((previous) => previous.map((alert) =>
        alert.id === guardianAlertId ? { ...alert, status } : alert
      ));
      showToast.success(`Status updated to ${status.replaceAll('_', ' ')}.`);
    } catch (error) {
      showToast.error(error.message || 'Could not update alert status.');
    } finally {
      setProcessingAlertId(null);
    }
  };

  if (loading) return <ZencaLoader fullScreen />;

  const pendingAlerts = alerts.filter((alert) => alert.status === 'pending');
  const activeAlerts = alerts.filter((alert) => ['accepted', 'en_route', 'arrived'].includes(alert.status));
  const completedAlerts = alerts.filter((alert) => ['completed', 'expired'].includes(alert.status));
  const declinedAlerts = alerts.filter((alert) => alert.status === 'declined');

  const getStatusColor = (status) => {
    const colors = {
      pending: 'bg-yellow-100 text-yellow-800',
      accepted: 'bg-blue-100 text-blue-800',
      en_route: 'bg-purple-100 text-purple-800',
      arrived: 'bg-green-100 text-green-800',
      completed: 'bg-gray-100 text-gray-800',
      expired: 'bg-red-100 text-red-800',
      declined: 'bg-gray-100 text-gray-700',
      cancelled: 'bg-red-100 text-red-800',
    };
    return colors[status] || 'bg-gray-100 text-gray-800';
  };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Guardian Dashboard</h1>
        <div className="flex items-center space-x-4">
          <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Available</label>
          <button
            type="button"
            disabled={availabilityLoading}
            onClick={handleAvailabilityToggle}
            className={`px-3 py-1 rounded-full text-sm font-semibold disabled:opacity-50 ${availability ? 'bg-green-500 text-white' : 'bg-gray-300 text-gray-700'}`}
          >
            {availabilityLoading ? 'Saving...' : availability ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
        When you are available, Zenca uses your current location to match nearby alerts. Your location is shared with authorized participants only while you are assigned to an active alert, and is cleared when you go offline.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <div className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow text-center">
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{pendingAlerts.length}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Pending</p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow text-center">
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{activeAlerts.length}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Active</p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow text-center">
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{completedAlerts.length}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Completed</p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow text-center">
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{declinedAlerts.length}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">Declined</p>
        </div>
      </div>

      <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Incoming Alerts</h2>
      {pendingAlerts.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400">No pending alerts.</p>
      ) : (
        <div className="space-y-3">
          {pendingAlerts.map((alert) => (
            <div key={alert.id} className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border-l-4 border-yellow-400">
              <p className="font-medium text-gray-900 dark:text-white">{alert.alerts?.text || 'Emergency alert'}</p>
              <p className="text-sm text-gray-500 dark:text-gray-400">{new Date(alert.created_at).toLocaleString()}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={processingAlertId === alert.id} onClick={() => acceptAlert(alert.id)} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1 rounded-md text-sm disabled:opacity-50">
                  Accept
                </button>
                <button type="button" disabled={processingAlertId === alert.id} onClick={() => declineAlert(alert.id)} className="border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 px-3 py-1 rounded-md text-sm disabled:opacity-50">
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="text-lg font-semibold text-gray-900 dark:text-white mt-6 mb-2">Active Alerts</h2>
      {activeAlerts.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400">No active alerts.</p>
      ) : (
        <div className="space-y-3">
          {activeAlerts.map((alert) => (
            <div key={alert.id} className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border-l-4 border-blue-400">
              <p className="font-medium text-gray-900 dark:text-white">{alert.alerts?.text || 'Alert'}</p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Status: <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${getStatusColor(alert.status)}`}>{alert.status.replaceAll('_', ' ')}</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {alert.status === 'accepted' && (
                  <button type="button" disabled={processingAlertId === alert.id} onClick={() => updateStatus(alert.id, 'en_route')} className="bg-purple-600 hover:bg-purple-700 text-white px-3 py-1 rounded-md text-sm disabled:opacity-50">En Route</button>
                )}
                {alert.status === 'en_route' && (
                  <button type="button" disabled={processingAlertId === alert.id} onClick={() => updateStatus(alert.id, 'arrived')} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1 rounded-md text-sm disabled:opacity-50">Arrived</button>
                )}
                {alert.status === 'arrived' && (
                  <button type="button" disabled={processingAlertId === alert.id} onClick={() => updateStatus(alert.id, 'completed')} className="bg-gray-600 hover:bg-gray-700 text-white px-3 py-1 rounded-md text-sm disabled:opacity-50">Resolve</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
