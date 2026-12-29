export function getDispatchHealthStatus(health) {
  if (!health || typeof health.needs_attention !== 'boolean') {
    return {
      label: 'Unknown',
      tone: 'neutral',
      description: 'No reliable worker health result is available yet.',
    };
  }
  if (health.needs_attention) {
    return {
      label: 'Attention required',
      tone: 'danger',
      description: 'One or more delivery or worker health thresholds need investigation.',
    };
  }
  return {
    label: 'Healthy at last check',
    tone: 'success',
    description: 'No configured queue or worker health threshold was breached at the last check.',
  };
}

export function formatDispatchTimestamp(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
}

export function getDispatchMetricCards(health) {
  const value = (key) => Number.isFinite(Number(health?.[key])) ? Number(health[key]) : '—';
  return [
    { label: 'Due queue', value: value('pending_due'), hint: 'Deliveries ready for processing' },
    { label: 'Overdue over 5 min', value: value('pending_over_5m'), hint: 'Pending beyond the expected worker interval' },
    { label: 'Failed in 24 hours', value: value('failed_last_24h'), hint: 'Terminal delivery failures' },
    { label: 'Awaiting receipt over 30 min', value: value('accepted_without_receipt_over_30m'), hint: 'Provider accepted, final receipt not observed' },
    { label: 'Stale worker leases', value: value('stale_leases_over_5m'), hint: 'Sending leases older than five minutes' },
  ];
}
