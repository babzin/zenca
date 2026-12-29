import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../services/supabase';
import ZencaLoader from '../components/ZencaLoader';
import { formatDispatchTimestamp, getDispatchHealthStatus, getDispatchMetricCards } from '../services/dispatchHealth';

const toneClasses = {
  danger: 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200',
  success: 'border-green-300 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200',
  neutral: 'border-gray-300 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200',
};

export default function AdminDispatchHealth() {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadHealth = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('guardian-admin', {
        body: { action: 'trusted_contact_dispatch_health' },
      });
      if (invokeError) throw invokeError;
      if (!data?.success) throw new Error(data?.error || 'Could not load dispatch monitoring.');
      setSnapshot(data);
    } catch (loadError) {
      setError(loadError.message || 'Trusted-contact dispatch monitoring is unavailable.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadHealth();
    const interval = window.setInterval(() => loadHealth(true), 60000);
    return () => window.clearInterval(interval);
  }, [loadHealth]);

  if (loading) return <div className="py-10"><ZencaLoader size="lg" /></div>;

  const health = snapshot?.health;
  const status = getDispatchHealthStatus(health);
  const metrics = getDispatchMetricCards(health);
  const runs = Array.isArray(snapshot?.runs) ? snapshot.runs : [];

  return (
    <section aria-labelledby="dispatch-health-heading" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="dispatch-health-heading" className="text-lg font-semibold text-gray-900 dark:text-white">Trusted-contact delivery operations</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Aggregate queue health and worker execution history. Refreshes every 60 seconds.</p>
        </div>
        <button type="button" onClick={() => loadHealth(true)} disabled={refreshing} className="rounded-md border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 disabled:opacity-50">
          {refreshing ? 'Refreshing…' : 'Refresh now'}
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <p className="font-semibold">Monitoring data could not be loaded</p>
          <p className="mt-1">{error}</p>
          <button type="button" onClick={() => loadHealth()} className="mt-3 underline">Try again</button>
        </div>
      )}

      <div className={`rounded-lg border p-4 ${toneClasses[status.tone]}`} role="status" aria-live="polite">
        <p className="font-semibold">{status.label}</p>
        <p className="mt-1 text-sm">{status.description}</p>
        <p className="mt-2 text-xs opacity-80">Last worker run: {formatDispatchTimestamp(health?.last_worker_run_at)} · Health checked: {formatDispatchTimestamp(health?.checked_at)}</p>
        {health?.last_worker_error_code && <p className="mt-1 text-xs font-mono">Worker error code: {health.last_worker_error_code}</p>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {metrics.map((metric) => (
          <article key={metric.label} className="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
            <p className="text-sm text-gray-500 dark:text-gray-400">{metric.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900 dark:text-white">{metric.value}</p>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{metric.hint}</p>
          </article>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <h3 className="font-semibold text-gray-900 dark:text-white">Recent worker runs</h3>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Aggregate counts only. No recipient identifiers, phone numbers or message content are shown.</p>
        </div>
        {runs.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-gray-500 dark:text-gray-400">No worker runs have been recorded. The scheduled worker may not have been installed or invoked yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-900/40">
                <tr>
                  {['Completed', 'Claimed', 'Accepted', 'Retried', 'Failed', 'Cancelled', 'Update errors', 'Worker error'].map((heading) => (
                    <th key={heading} scope="col" className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {runs.map((run, index) => (
                  <tr key={`${run.completed_at}-${index}`}>
                    <td className="whitespace-nowrap px-3 py-2 text-sm text-gray-700 dark:text-gray-300">{formatDispatchTimestamp(run.completed_at)}</td>
                    {['claimed', 'accepted', 'retried', 'failed', 'cancelled', 'update_failures'].map((key) => (
                      <td key={key} className="px-3 py-2 text-sm tabular-nums text-gray-700 dark:text-gray-300">{Number(run[key] ?? 0)}</td>
                    ))}
                    <td className="px-3 py-2 text-xs font-mono text-gray-600 dark:text-gray-400">{run.error_code || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
        <p className="font-semibold">What this dashboard does not prove</p>
        <p className="mt-1">Worker telemetry is not a live Twilio connectivity check, a WhatsApp template approval check, or proof that a message appeared on a recipient's handset. Provider delivery receipts are reflected only when the signed callback reaches Zenca. Hosted cron installation and alert routing must be verified separately in staging.</p>
      </div>
    </section>
  );
}
