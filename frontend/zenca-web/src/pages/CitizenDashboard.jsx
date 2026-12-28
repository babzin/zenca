import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocation } from '../hooks/useLocation';
import { sendAlert, fetchNearbyAlerts } from '../services/alerts';
import { supabase } from '../services/supabase';
import AlertCard from '../components/AlertCard';
import ShareModal from '../components/ShareModal';
import ZencaLoader from '../components/ZencaLoader';
import { showToast } from '../utils/toast';
import { isFreshAlertLocation, validateNativeSosRequest } from '../services/nativeSos';

export default function CitizenDashboard() {
  const navigate = useNavigate();
  const { position, error, loading: locationLoading } = useLocation();
  const [alerts, setAlerts] = useState([]);
  const [sosText, setSosText] = useState('');
  const [category, setCategory] = useState('other');
  const [sending, setSending] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [lastAlert, setLastAlert] = useState(null);
  const sosInFlightRef = useRef(false);

  // Fetch alerts when location is available
  useEffect(() => {
    if (position) {
      fetchNearbyAlerts(position.lat, position.lng, 5)
        .then(setAlerts)
        .catch((err) => {
          console.error(err);
          showToast.error('Failed to load nearby alerts');
        });
    }
  }, [position]);

  const sendSOS = async (locationOverride = null, requestId = null) => {
    if (sosInFlightRef.current) return;
    const selectedPosition = locationOverride || position;
    if (!isFreshAlertLocation(selectedPosition)) {
      showToast.error('A fresh, accurate location is required. Please retry GPS and try again.');
      return;
    }

    sosInFlightRef.current = true;
    setSending(true);
    try {
      const alertResult = await sendAlert(
        sosText || 'SOS',
        category,
        selectedPosition.lat,
        selectedPosition.lng,
        requestId
      );
      const alertId = alertResult.id;
      // Fetch the full alert details to share
      const { data: alertData } = await supabase
        .from('alerts')
        .select('id, text, category, location, alert_status, severity, created_at')
        .eq('id', alertId)
        .single();
      setLastAlert({
        ...(alertData || {}),
        id: alertData?.id || alertId,
        text: alertData?.text || sosText || 'SOS',
        category: alertData?.category || category,
        created_at: alertData?.created_at || new Date().toISOString(),
        latitude: selectedPosition.lat,
        longitude: selectedPosition.lng,
        accuracy: selectedPosition.accuracy,
      });
      setShowShareModal(true);
      const matching = alertResult.guardianMatching || {};
      if (alertResult.duplicate) {
        showToast.success('An open alert for this incident already exists. Showing the existing alert.');
      } else if (matching.status === 'failed') {
        showToast.error('Alert created, but nearby guardian matching failed. Your alert is saved.');
      } else if (Number(matching.total_active_assignments) > 0) {
        showToast.success(`Alert created. ${matching.total_active_assignments} nearby guardian(s) assigned. Push delivery is not yet confirmed.`);
      } else {
        showToast.success('Alert created. No available nearby guardians were found.');
      }
      // Reset form
      setSosText('');
      setCategory('other');
      // Navigate to alert detail after a short delay
      setTimeout(() => {
        navigate(`/alert/${alertId}`);
      }, 1500);
    } catch (err) {
      showToast.error('❌ Failed to send SOS: ' + err.message);
    } finally {
      sosInFlightRef.current = false;
      setSending(false);
    }
  };

  useEffect(() => {
    const handleNativeSos = (event) => {
      const rawRequest = event?.detail || window.__ZencaNativeSosRequest;
      window.__ZencaNativeSosRequest = null;
      const request = validateNativeSosRequest(rawRequest);
      if (!request) {
        showToast.error('The native SOS location is invalid or expired. Please try again.');
        return;
      }
      void sendSOS({
        lat: request.latitude,
        lng: request.longitude,
        accuracy: request.accuracyM,
        timestamp: Date.parse(request.capturedAt),
      }, request.requestId);
    };

    window.addEventListener('zenca-native-sos-request', handleNativeSos);
    if (window.__ZencaNativeSosRequest) handleNativeSos({ detail: window.__ZencaNativeSosRequest });
    return () => window.removeEventListener('zenca-native-sos-request', handleNativeSos);
  }, [position, sosText, category]);

  if (locationLoading) {
    return <ZencaLoader fullScreen />;
  }

  return (
    <div className="h-full flex flex-col">
      {/* SOS Button – Big Circle */}
      <div className="flex-1 flex items-center justify-center py-4">
        <button
          onClick={() => sendSOS()}
          disabled={sending || !position}
          className="w-56 h-56 rounded-full bg-primary hover:bg-red-700 text-white text-3xl font-bold shadow-2xl transition-transform duration-200 hover:scale-105 focus:outline-none focus:ring-8 focus:ring-red-300 disabled:opacity-50 disabled:cursor-not-allowed"
          style={{
            boxShadow: '0 0 0 8px rgba(211, 47, 47, 0.2), 0 10px 25px -5px rgba(0,0,0,0.3)',
          }}
        >
          {sending ? '⏳' : '🚨 SOS'}
        </button>
      </div>

      {/* Location status */}
      {!position && !locationLoading && (
        <p className="text-center text-red-500 text-sm mt-2">Location unavailable. Please enable GPS.</p>
      )}

      {/* Always‑Visible Form */}
      <div className="bg-white dark:bg-gray-800 p-4 rounded-t-2xl shadow-lg mt-2">
        <div className="space-y-3">
          <input
            type="text"
            maxLength={140}
            placeholder="Describe the threat (optional, max 140 chars)"
            className="w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white"
            value={sosText}
            onChange={(e) => setSosText(e.target.value)}
          />
          <div className="flex flex-wrap gap-3">
            <select
              className="flex-1 min-w-[120px] border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="kidnapping">Kidnapping</option>
              <option value="banditry">Banditry</option>
              <option value="terrorism">Terrorism</option>
              <option value="accident">Accident</option>
              <option value="other">Other</option>
            </select>
            <span className="text-xs text-gray-500 dark:text-gray-400 self-center">
              Photo and audio evidence uploads are being prepared.
            </span>
          </div>
          <button
            onClick={() => sendSOS()}
            disabled={sending || !position}
            className="w-full bg-primary hover:bg-red-700 text-white font-bold py-2 px-4 rounded-md disabled:opacity-50"
          >
            {sending ? 'Sending...' : 'Send SOS'}
          </button>
        </div>
      </div>

      {/* Alert List */}
      <div className="mt-4 bg-white dark:bg-gray-800 rounded-t-2xl shadow-lg p-4 max-h-60 overflow-y-auto">
        <div className="flex justify-between items-center mb-2">
          <h3 className="text-sm font-semibold text-gray-600 dark:text-gray-400">Nearby Alerts</h3>
          {alerts.length > 3 && (
            <button
              onClick={() => navigate('/alerts')}
              className="text-xs text-primary hover:underline"
            >
              View all →
            </button>
          )}
        </div>
        {alerts.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400">No alerts nearby.</p>
        ) : (
          alerts.slice(0, 3).map((alert) => (
            <AlertCard key={alert.id} alert={alert} onClick={() => navigate(`/alert/${alert.id}`)} />
          ))
        )}
      </div>

      {/* Share Modal */}
      {lastAlert && (
        <ShareModal
          alert={lastAlert}
          isOpen={showShareModal}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </div>
  );
}