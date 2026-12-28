import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocation } from '../hooks/useLocation';
import { sendAlert, fetchNearbyAlerts } from '../services/alerts';
import { supabase } from '../services/supabase';
import AlertCard from '../components/AlertCard';
import ShareModal from '../components/ShareModal';
import ZencaLoader from '../components/ZencaLoader';
import { showToast } from '../utils/toast';

export default function CitizenDashboard() {
  const navigate = useNavigate();
  const { position, error, loading: locationLoading } = useLocation();
  const [alerts, setAlerts] = useState([]);
  const [sosText, setSosText] = useState('');
  const [category, setCategory] = useState('other');
  const [sending, setSending] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [lastAlert, setLastAlert] = useState(null);
  const [showNativeSosPrompt, setShowNativeSosPrompt] = useState(false);
  const [nativeSosCountdown, setNativeSosCountdown] = useState(null);
  const [nativeSosError, setNativeSosError] = useState('');
  const nativeSosPromptOpenRef = useRef(false);
  const nativeSosRequestIdRef = useRef(null);

  const hasFreshLocation = (candidate = position) => {
    if (!candidate || !Number.isFinite(candidate.timestamp)) return false;
    const age = Date.now() - candidate.timestamp;
    return age >= -60 * 1000 && age <= 2 * 60 * 1000;
  };

  useEffect(() => {
    const openNativeSosPrompt = () => {
      if (nativeSosPromptOpenRef.current || sending) return;
      nativeSosPromptOpenRef.current = true;
      globalThis.__ZencaNativeSosPending = false;
      nativeSosRequestIdRef.current = globalThis.crypto?.randomUUID?.() || null;
      setNativeSosError('');
      setShowNativeSosPrompt(true);
      setNativeSosCountdown(hasFreshLocation(position) ? 10 : null);
      if (!hasFreshLocation(position)) {
        setNativeSosError('No fresh location is available. Choose Share current location from the Android app menu. Zenca will not request location automatically.');
      }
    };

    const handleNativeSosCancel = () => {
      nativeSosPromptOpenRef.current = false;
      nativeSosRequestIdRef.current = null;
      globalThis.__ZencaNativeSosPending = false;
      setShowNativeSosPrompt(false);
      setNativeSosCountdown(null);
      setNativeSosError('');
    };

    window.addEventListener('zenca-native-sos-trigger', openNativeSosPrompt);
    window.addEventListener('zenca-native-sos-cancel', handleNativeSosCancel);
    if (globalThis.__ZencaNativeSosPending === true) openNativeSosPrompt();

    return () => {
      window.removeEventListener('zenca-native-sos-trigger', openNativeSosPrompt);
      window.removeEventListener('zenca-native-sos-cancel', handleNativeSosCancel);
    };
  }, [position, sending]);

  useEffect(() => {
    if (!showNativeSosPrompt) return;
    if (hasFreshLocation(position)) {
      setNativeSosError('');
      if (nativeSosCountdown === null) setNativeSosCountdown(10);
    } else if (nativeSosCountdown !== null) {
      setNativeSosCountdown(null);
      setNativeSosError('The location fix is no longer fresh. Share your current location again before confirming.');
    }
  }, [position, showNativeSosPrompt, nativeSosCountdown]);

  useEffect(() => {
    if (!showNativeSosPrompt || nativeSosCountdown === null || sending) return undefined;
    if (nativeSosCountdown <= 0) {
      nativeSosPromptOpenRef.current = false;
      nativeSosRequestIdRef.current = null;
      globalThis.__ZencaNativeSosPending = false;
      setShowNativeSosPrompt(false);
      setNativeSosCountdown(null);
      setNativeSosError('');
      showToast.info('The volume-key SOS prompt expired without sending an alert.');
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setNativeSosCountdown((value) => value === null ? null : value - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [showNativeSosPrompt, nativeSosCountdown, sending]);

  const cancelNativeSosPrompt = () => {
    nativeSosPromptOpenRef.current = false;
    nativeSosRequestIdRef.current = null;
    globalThis.__ZencaNativeSosPending = false;
    setShowNativeSosPrompt(false);
    setNativeSosCountdown(null);
    setNativeSosError('');
    showToast.info('SOS shortcut cancelled. No alert was sent.');
  };

  const confirmNativeSosPrompt = async () => {
    if (sending) return;
    if (!hasFreshLocation(position)) {
      setNativeSosError('Share a fresh location from the Android app menu before confirming.');
      setNativeSosCountdown(null);
      return;
    }
    if (!nativeSosRequestIdRef.current) {
      setNativeSosError('A secure request identifier could not be created. Cancel and try again.');
      return;
    }

    const sent = await sendSOS({
      text: 'SOS triggered by the native volume-key shortcut',
      category: 'other',
      requestId: nativeSosRequestIdRef.current,
      fromNativeShortcut: true,
    });
    if (sent) {
      nativeSosPromptOpenRef.current = false;
      nativeSosRequestIdRef.current = null;
      globalThis.__ZencaNativeSosPending = false;
      setShowNativeSosPrompt(false);
      setNativeSosCountdown(null);
      setNativeSosError('');
    } else {
      setNativeSosCountdown(10);
    }
  };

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

  const sendSOS = async (options = {}) => {
    if (!hasFreshLocation(position)) {
      const message = 'A fresh location is required. Share your current location and try again.';
      showToast.error(message);
      if (options.fromNativeShortcut) setNativeSosError(message);
      return false;
    }
    setSending(true);
    try {
      const alertResult = await sendAlert(
        options.text || sosText || 'SOS',
        options.category || category,
        position.lat,
        position.lng,
        options.requestId || null
      );
      const alertId = alertResult.id;
      // Fetch the full alert details to share
      const { data: alertData } = await supabase
        .from('alerts')
        .select('id, text, category, location, alert_status, severity, created_at')
        .eq('id', alertId)
        .single();
      setLastAlert(alertData);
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
      return true;
    } catch (err) {
      showToast.error('Failed to send SOS: ' + err.message);
      if (options.fromNativeShortcut) setNativeSosError(err.message);
      return false;
    } finally {
      setSending(false);
    }
  };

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

      {showNativeSosPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="presentation">
          <section
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl dark:bg-gray-800"
            role="dialog"
            aria-modal="true"
            aria-labelledby="native-sos-title"
            aria-describedby="native-sos-description"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !sending) cancelNativeSosPrompt();
            }}
          >
            <h2 id="native-sos-title" className="text-xl font-bold text-gray-900 dark:text-white">
              Confirm emergency SOS
            </h2>
            <p id="native-sos-description" className="mt-3 text-sm text-gray-700 dark:text-gray-300">
              The volume-key shortcut was detected. Confirm only if you need to create an emergency alert. Nothing has been sent yet.
            </p>
            {nativeSosCountdown !== null ? (
              <p className="mt-4 text-center text-3xl font-bold text-red-600" aria-live="polite">
                {nativeSosCountdown}s
              </p>
            ) : (
              <p className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {nativeSosError || 'A fresh location is required before this alert can be confirmed.'}
              </p>
            )}
            {nativeSosCountdown !== null && nativeSosError && (
              <p className="mt-3 text-sm text-red-600" role="alert">{nativeSosError}</p>
            )}
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={cancelNativeSosPrompt}
                autoFocus
                disabled={sending}
                className="flex-1 rounded-md bg-gray-200 px-4 py-3 font-semibold text-gray-900 disabled:opacity-50 dark:bg-gray-700 dark:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmNativeSosPrompt}
                disabled={sending || !hasFreshLocation(position)}
                className="flex-1 rounded-md bg-red-600 px-4 py-3 font-semibold text-white disabled:opacity-50"
              >
                {sending ? 'Sending...' : 'Confirm SOS'}
              </button>
            </div>
          </section>
        </div>
      )}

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