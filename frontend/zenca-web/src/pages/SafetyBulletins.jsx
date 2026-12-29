import React, { useCallback, useEffect, useState } from 'react';
import { useLocation } from '../hooks/useLocation';
import {
  checkSafetyBulletinPublisher,
  createAndPublishSafetyBulletin,
  fetchSafetyBulletins,
  fetchSafetyBulletinAnalytics,
  withdrawSafetyBulletin,
} from '../services/safetyBulletins';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';

const initialForm = {
  category: 'verified_incident',
  severity: 'medium',
  title: '',
  summary: '',
  source_name: '',
  source_url: '',
  source_published_at: '',
  area_label: '',
  latitude: '',
  longitude: '',
  radius_m: 5000,
  expires_at: '',
};

function dateTimeLocalAfter(hours) {
  const date = new Date(Date.now() + hours * 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function displayDate(value) {
  return new Date(value).toLocaleString();
}

export default function SafetyBulletins() {
  const { position, loading: locationLoading } = useLocation();
  const [bulletins, setBulletins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [publisher, setPublisher] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [saving, setSaving] = useState(false);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');

  const refresh = useCallback(async () => {
    if (!position) {
      setBulletins([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setBulletins(await fetchSafetyBulletins(position.lat, position.lng));
    } catch (error) {
      showToast.error(error.message || 'Could not load local safety updates.');
    } finally {
      setLoading(false);
    }
  }, [position]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!position) return;
    setForm((current) => ({
      ...current,
      latitude: current.latitude || String(position.lat),
      longitude: current.longitude || String(position.lng),
    }));
  }, [position]);

  useEffect(() => {
    let active = true;
    checkSafetyBulletinPublisher()
      .then((allowed) => { if (active) setPublisher(allowed); })
      .catch(() => { if (active) setPublisher(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!publisher) return undefined;
    let active = true;
    setAnalyticsLoading(true);
    fetchSafetyBulletinAnalytics()
      .then((result) => { if (active) { setAnalytics(result); setAnalyticsError(''); } })
      .catch((error) => { if (active) setAnalyticsError(error.message || 'Could not load bulletin analytics.'); })
      .finally(() => { if (active) setAnalyticsLoading(false); });
    return () => { active = false; };
  }, [publisher]);

  const update = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    const latitude = Number(form.latitude);
    const longitude = Number(form.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
      || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      showToast.error('Enter valid latitude and longitude for the affected area.');
      return;
    }
    setSaving(true);
    try {
      const result = await createAndPublishSafetyBulletin({
        ...form,
        latitude,
        longitude,
        radius_m: Number(form.radius_m),
        source_published_at: new Date(form.source_published_at).toISOString(),
        expires_at: new Date(form.expires_at).toISOString(),
      });
      showToast.success(`Safety bulletin published. ${result.queued ?? 0} device notification(s) queued.`);
      setForm({ ...initialForm, source_published_at: '', expires_at: '' });
      await refresh();
    } catch (error) {
      showToast.error(error.message || 'Could not publish safety bulletin.');
    } finally {
      setSaving(false);
    }
  };

  const withdraw = async (id) => {
    setSaving(true);
    try {
      await withdrawSafetyBulletin(id, 'Administrator withdrawal');
      showToast.success('Bulletin withdrawn.');
      await refresh();
    } catch (error) {
      showToast.error(error.message || 'Could not withdraw bulletin.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-primary">Local safety information</p>
        <h1 className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">Safety alerts</h1>
        <p className="mt-2 max-w-3xl text-sm text-gray-600 dark:text-gray-300">
          Source-attributed updates for your current area. Check the original source and its timestamp before acting.
          Zenca does not independently verify live events or replace emergency services.
        </p>
      </header>

      {!position && !locationLoading && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="status">
          Location is unavailable. Allow location access to see safety bulletins relevant to your area.
        </div>
      )}

      {publisher && (
        <section className="rounded-xl bg-white p-4 shadow dark:bg-gray-800" aria-labelledby="safety-analytics-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="safety-analytics-heading" className="text-lg font-semibold text-gray-900 dark:text-white">Safety bulletin analytics</h2>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Platform-admin view · rolling 30 days · aggregate counts only</p>
            </div>
            <button type="button" onClick={() => {
              setAnalyticsLoading(true);
              fetchSafetyBulletinAnalytics()
                .then((result) => { setAnalytics(result); setAnalyticsError(''); })
                .catch((error) => setAnalyticsError(error.message || 'Could not refresh analytics.'))
                .finally(() => setAnalyticsLoading(false));
            }} disabled={analyticsLoading} className="text-sm font-medium text-primary disabled:opacity-50">
              {analyticsLoading ? 'Refreshing…' : 'Refresh analytics'}
            </button>
          </div>
          {analyticsError ? <p role="alert" className="mt-3 text-sm text-red-600">{analyticsError}</p> : null}
          {analyticsLoading && !analytics ? <p className="mt-3 text-sm text-gray-500">Loading aggregate metrics…</p> : null}
          {analytics && (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-gray-700"><p className="text-xs text-gray-500 dark:text-gray-300">Bulletins created</p><p className="text-2xl font-bold">{analytics.total}</p></div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-gray-700"><p className="text-xs text-gray-500 dark:text-gray-300">Published</p><p className="text-2xl font-bold">{analytics.status_counts?.published || 0}</p></div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-gray-700"><p className="text-xs text-gray-500 dark:text-gray-300">Withdrawn</p><p className="text-2xl font-bold">{analytics.status_counts?.withdrawn || 0}</p></div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-gray-700"><p className="text-xs text-gray-500 dark:text-gray-300">Expired</p><p className="text-2xl font-bold">{analytics.status_counts?.expired || 0}</p></div>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="text-sm font-semibold">By category</h3>
                  {Object.entries(analytics.category_counts || {}).length ? Object.entries(analytics.category_counts).map(([key, count]) => (
                    <div key={key} className="mt-2 flex justify-between gap-3 text-sm"><span className="text-gray-600 dark:text-gray-300">{key.replaceAll('_', ' ')}</span><strong>{count}</strong></div>
                  )) : <p className="mt-2 text-sm text-gray-500">No bulletin activity in this period.</p>}
                </div>
                <div>
                  <h3 className="text-sm font-semibold">Notification delivery outcomes</h3>
                  {Object.entries(analytics.notification_counts || {}).length ? Object.entries(analytics.notification_counts).map(([key, count]) => (
                    <div key={key} className="mt-2 flex justify-between gap-3 text-sm"><span className="text-gray-600 dark:text-gray-300">{key.replaceAll('_', ' ')}</span><strong>{count}</strong></div>
                  )) : <p className="mt-2 text-sm text-gray-500">No safety bulletin notifications recorded.</p>}
                </div>
              </div>
              <div className="mt-4">
                <h3 className="text-sm font-semibold">Daily bulletin creation</h3>
                <div className="mt-2 grid grid-cols-10 gap-1" aria-label="Daily bulletin creation counts for the last 30 days">
                  {(analytics.daily_counts || []).map((item) => (
                    <div key={item.date} title={item.date + ': ' + item.count} className="min-w-0 rounded bg-slate-100 px-1 py-2 text-center text-xs dark:bg-gray-700">
                      <span className="block font-semibold">{item.count}</span>
                      <span className="sr-only">{item.date}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {publisher && (
        <section className="rounded-xl bg-white p-4 shadow dark:bg-gray-800">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Publish a source-backed bulletin</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            Platform administrators only. Enter a current, independently checked source. Publishing is immediate and audited.
          </p>
          <form onSubmit={submit} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="text-sm">Category
              <select name="category" value={form.category} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700">
                <option value="verified_incident">Verified incident</option>
                <option value="road_closure">Road closure</option>
                <option value="environmental_hazard">Environmental hazard</option>
                <option value="emergency_information">Emergency information</option>
              </select>
            </label>
            <label className="text-sm">Severity
              <select name="severity" value={form.severity} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700">
                <option value="low">Low</option><option value="medium">Medium</option>
                <option value="high">High</option><option value="critical">Critical</option>
              </select>
            </label>
            <label className="text-sm md:col-span-2">Title
              <input name="title" required minLength={8} maxLength={120} value={form.title} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm md:col-span-2">Summary
              <textarea name="summary" required minLength={20} maxLength={1200} rows={3} value={form.summary} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Source name
              <input name="source_name" required minLength={2} maxLength={160} value={form.source_name} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Source URL (HTTPS)
              <input name="source_url" type="url" required pattern="https://.*" value={form.source_url} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Source publication date
              <input name="source_published_at" type="datetime-local" required value={form.source_published_at} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Area label
              <input name="area_label" required minLength={2} maxLength={120} value={form.area_label} onChange={update} placeholder="Neighbourhood / district" className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Affected area latitude
              <input name="latitude" type="number" required min="-90" max="90" step="any" value={form.latitude} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Affected area longitude
              <input name="longitude" type="number" required min="-180" max="180" step="any" value={form.longitude} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <label className="text-sm">Notification radius
              <select name="radius_m" value={form.radius_m} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700">
                <option value={1000}>1 km</option><option value={5000}>5 km</option>
                <option value={10000}>10 km</option><option value={25000}>25 km</option>
                <option value={50000}>50 km</option>
              </select>
            </label>
            <label className="text-sm">Expires at
              <input name="expires_at" type="datetime-local" required min={dateTimeLocalAfter(1)} max={dateTimeLocalAfter(24 * 7)} value={form.expires_at} onChange={update} className="mt-1 w-full rounded border p-2 dark:bg-gray-700" />
            </label>
            <div className="md:col-span-2 text-xs text-gray-500 dark:text-gray-400">
              Coordinates are prefilled from your GPS when available. Set the point at the affected area, not your current position, before publishing.
            </div>
            <button type="submit" disabled={saving} className="rounded bg-primary px-4 py-2 font-semibold text-white disabled:opacity-50 md:col-span-2">
              {saving ? 'Publishing…' : 'Create and publish bulletin'}
            </button>
          </form>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Updates near you</h2>
          <button type="button" onClick={() => void refresh()} disabled={loading || !position} className="text-sm font-medium text-primary disabled:opacity-50">Refresh</button>
        </div>
        {loading || locationLoading ? <div className="py-8"><ZencaLoader size="sm" /></div> : null}
        {!loading && bulletins.length === 0 && position && (
          <p className="rounded-lg bg-white p-4 text-sm text-gray-600 dark:bg-gray-800 dark:text-gray-300">No current source-backed bulletins match your location.</p>
        )}
        {bulletins.map((bulletin) => (
          <article key={bulletin.id} className="rounded-lg bg-white p-4 shadow dark:bg-gray-800">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase">
              <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">{bulletin.category.replaceAll('_', ' ')}</span>
              <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-900">{bulletin.severity}</span>
              <span className="text-gray-500 dark:text-gray-400">{Math.round(bulletin.distance_m)} m away</span>
            </div>
            <h3 className="mt-2 text-lg font-semibold text-gray-900 dark:text-white">{bulletin.title}</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-200">{bulletin.summary}</p>
            <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
              Area: {bulletin.area_label} · Published: {displayDate(bulletin.published_at)} · Expires: {displayDate(bulletin.expires_at)}
            </p>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Source: <a href={bulletin.source_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline">{bulletin.source_name}</a>
              {' '}· Source date: {displayDate(bulletin.source_published_at)}
            </p>
            {publisher && (
              <button type="button" disabled={saving} onClick={() => void withdraw(bulletin.id)} className="mt-3 text-sm font-semibold text-red-600 underline disabled:opacity-50">Withdraw bulletin</button>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
