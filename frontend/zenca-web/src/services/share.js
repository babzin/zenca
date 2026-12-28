const getAlertCoordinates = (alert) => {
  if (alert?.latitude === null || alert?.latitude === undefined
    || alert?.longitude === null || alert?.longitude === undefined) return null;
  const latitude = Number(alert.latitude);
  const longitude = Number(alert.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return null;
  }
  return { latitude, longitude };
};

const getAlertTime = (alert) => {
  const timestamp = Date.parse(alert?.created_at || '');
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : 'Time unavailable';
};

export const normalizeE164Phone = (value) => {
  const normalized = String(value ?? '').trim().replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
};

export const generateTrustedContactMessage = (alert) => {
  const category = String(alert?.category || 'Emergency').slice(0, 80);
  const details = String(alert?.text || 'The sender requested emergency assistance.').slice(0, 500);
  const coordinates = getAlertCoordinates(alert);
  const locationLine = coordinates
    ? `Location: https://www.google.com/maps/search/?api=1&query=${coordinates.latitude},${coordinates.longitude}`
    : 'Location: unavailable. Please contact the sender for their current location.';
  const accuracy = Number(alert?.accuracy);
  const accuracyLine = Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 10000
    ? `Location accuracy: approximately ${Math.round(accuracy)} metres.\n`
    : '';
  const reference = alert?.id ? `Alert reference: ${String(alert.id).slice(0, 64)}\n` : '';

  return [
    '🚨 ZENCA SOS ALERT',
    `Type: ${category.toUpperCase()}`,
    `Details: ${details}`,
    `Time: ${getAlertTime(alert)}`,
    locationLine,
    accuracyLine.trim(),
    reference.trim(),
  ].filter(Boolean).join('\n');
};

export const createSmsComposeUrl = (phone, message) => {
  const normalized = normalizeE164Phone(phone);
  if (!normalized) throw new Error('Use an international phone number with country code, such as +2348012345678.');
  return `sms:${normalized}?body=${encodeURIComponent(String(message ?? ''))}`;
};

export const createWhatsAppComposeUrl = (phone, message) => {
  const normalized = normalizeE164Phone(phone);
  if (!normalized) throw new Error('Use an international phone number with country code, such as +2348012345678.');
  return `https://wa.me/${normalized.slice(1)}?text=${encodeURIComponent(String(message ?? ''))}`;
};

export const generateShareMessage = (alert) => {
  const contactMessage = generateTrustedContactMessage(alert);
  return `${contactMessage}\n\n📲 Download Zenca: https://zenca.com/download`;
};

export const shareViaWhatsApp = (message) => {
  const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
};

export const shareViaTwitter = (message) => {
  const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
};

export const shareViaFacebook = (message) => {
  const url = `https://www.facebook.com/sharer/sharer.php?quote=${encodeURIComponent(message)}&u=${encodeURIComponent('https://zenca.com')}`;
  window.open(url, '_blank');
};

export const shareViaTelegram = (message) => {
  const url = `https://t.me/share/url?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
};

export const copyToClipboard = (message) => {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(message).then(() => {
      alert('Link copied to clipboard!');
    }).catch(() => {
      const textarea = document.createElement('textarea');
      textarea.value = message;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      alert('Link copied to clipboard!');
    });
  } else {
    const textarea = document.createElement('textarea');
    textarea.value = message;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    alert('Link copied to clipboard!');
  }
};

export const shareViaNative = async (message) => {
  if (navigator.share) {
    try {
      await navigator.share({
        title: 'Zenca SOS Alert',
        text: message,
      });
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Share failed:', err);
      }
    }
  } else {
    shareViaWhatsApp(message);
  }
};
