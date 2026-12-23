import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../services/supabase';
import { parsePostgisPoint } from '../utils/geo';
import { cancelAlert, resolveAlert } from '../services/alerts';
import ChatBubble from '../components/ChatBubble';
import ZencaLoader from '../components/ZencaLoader';
import { showToast } from '../utils/toast';

export default function AlertDetail() {
  const { id } = useParams();
  const [isGuardian, setIsGuardian] = useState(false);
  const [alert, setAlert] = useState(null);
  const [responders, setResponders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [viewerRole, setViewerRole] = useState('unknown');
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const fetchAlert = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const { data, error } = await supabase.functions.invoke('track-alert', {
          body: { alert_id: id },
        });
        if (error) throw error;
        if (!data?.success || !data.alert) throw new Error(data?.error || 'Alert not found or access denied.');
        if (active) {
          setAlert(data.alert);
          setResponders(Array.isArray(data.responders) ? data.responders : []);
          setIsGuardian(data.viewer_role === 'guardian');
          setViewerRole(data.viewer_role || 'unknown');
        }
      } catch (error) {
        console.error('Error fetching authorized alert details:', error);
        if (active) {
          setAlert(null);
          setLoadError(error.message || 'Could not load alert details.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    if (id) fetchAlert();
    else {
      setLoadError('Invalid alert identifier.');
      setLoading(false);
    }

    return () => { active = false; };
  }, [id]);

  if (loading) return <ZencaLoader fullScreen />;

  if (!alert) {
    return (
      <div className="text-center py-12 text-gray-600 dark:text-gray-400" role="alert">
        {loadError || 'Alert not found or you are not authorized to view it.'}
      </div>
    );
  }

  const getCategoryName = (cat) => {
    const names = {
      kidnapping: 'Kidnapping',
      banditry: 'Banditry',
      terrorism: 'Terrorism',
      accident: 'Accident',
      other: 'Other',
    };
    return names[cat] || cat;
  };

  const handleCallEmergency = () => {
    window.location.href = 'tel:112';
  };

  const handleAlertAction = async (action) => {
    if (actionLoading) return;
    setActionLoading(true);
    try {
      const result = action === 'cancel'
        ? await cancelAlert(id)
        : await resolveAlert(id);
      setAlert((current) => current ? { ...current, status: result.status } : current);
      showToast.success(action === 'cancel' ? 'Alert cancelled.' : 'Alert marked as resolved.');
    } catch (error) {
      showToast.error(error.message || `Could not ${action} this alert.`);
    } finally {
      setActionLoading(false);
    }
  };

  const point = parsePostgisPoint(alert.location);
  const latitude = point?.latitude ?? null;
  const longitude = point?.longitude ?? null;

  return (
    <div className="max-w-2xl mx-auto relative">
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-6">
        <div className="flex justify-between items-start gap-3">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Alert Details</h1>
          <div className="flex flex-wrap justify-end gap-2">
            <span className="px-3 py-1 text-sm font-semibold rounded-full bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200">
              {getCategoryName(alert.category)}
            </span>
            {alert.severity && (
              <span className="px-3 py-1 text-sm font-semibold rounded-full bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200">
                {String(alert.severity).toUpperCase()} SEVERITY
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <p className="text-gray-800 dark:text-gray-200 text-lg">
            {alert.text || 'No description provided.'}
          </p>

          <div className="text-sm text-gray-500 dark:text-gray-400">
            <p>Sent: {new Date(alert.created_at).toLocaleString()}</p>
            {alert.updated_at && <p>Updated: {new Date(alert.updated_at).toLocaleString()}</p>}
            {alert.status && <p>Status: <span className="font-semibold">{alert.status}</span></p>}
          </div>

          {alert.photo_url && (
            <div className="mt-3">
              <img src={alert.photo_url} alt="Alert attachment" className="rounded-lg max-h-80 w-full object-cover" />
            </div>
          )}

          {alert.audio_url && (
            <div className="mt-3">
              <audio controls className="w-full">
                <source src={alert.audio_url} type="audio/mp4" />
                Your browser does not support the audio element.
              </audio>
            </div>
          )}

          {latitude !== null && longitude !== null && (
            <div className="mt-3">
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Location: {latitude.toFixed(6)}, {longitude.toFixed(6)}
              </p>
            </div>
          )}

          {responders.length > 0 && (
            <section className="mt-4 border-t border-gray-200 dark:border-gray-700 pt-4">
              <h2 className="font-semibold text-gray-900 dark:text-white">Assigned responders</h2>
              <ul className="mt-2 space-y-2">
                {responders.map((responder, index) => (
                  <li key={responder.status + responder.assigned_at + index} className="text-sm text-gray-600 dark:text-gray-300">
                    {responder.name} · {String(responder.status || 'assigned').replaceAll('_', ' ')}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="flex flex-wrap gap-3 mt-4">
            <button type="button" onClick={handleCallEmergency} className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-md text-sm font-medium">
              Call 112
            </button>
            {viewerRole === 'owner' && ['pending', 'active', 'en_route'].includes(alert.status) && (
              <>
                <button
                  type="button"
                  onClick={() => handleAlertAction('resolve')}
                  disabled={actionLoading}
                  className="bg-green-700 hover:bg-green-800 disabled:opacity-50 text-white px-4 py-2 rounded-md text-sm font-medium"
                >
                  {actionLoading ? 'Updating...' : 'Mark Resolved'}
                </button>
                <button
                  type="button"
                  onClick={() => handleAlertAction('cancel')}
                  disabled={actionLoading}
                  className="bg-gray-600 hover:bg-gray-700 disabled:opacity-50 text-white px-4 py-2 rounded-md text-sm font-medium"
                >
                  Cancel Alert
                </button>
              </>
            )}
            {latitude !== null && longitude !== null && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md text-sm font-medium inline-block"
              >
                View on Map
              </a>
            )}
          </div>
        </div>
      </div>

      {!['completed', 'resolved', 'expired', 'cancelled'].includes(alert.status) && (
        <ChatBubble alertId={id} isGuardian={isGuardian} />
      )}
    </div>
  );
}
