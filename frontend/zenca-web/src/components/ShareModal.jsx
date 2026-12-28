import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  generateShareMessage,
  generateTrustedContactMessage,
  createSmsComposeUrl,
  createWhatsAppComposeUrl,
  normalizeE164Phone,
  shareViaWhatsApp,
  shareViaTwitter,
  shareViaFacebook,
  shareViaTelegram,
  copyToClipboard,
  shareViaNative,
} from '../services/share';
import { getTrustedContacts } from '../services/trustedContacts';
import {
  getTrustedContactChannelConsent,
  getTrustedContactChannelEligibility,
} from '../services/trustedContactConsent';
import { showToast } from '../utils/toast';

export default function ShareModal({ alert, isOpen, onClose }) {
  const [contacts, setContacts] = useState([]);
  const [eligibility, setEligibility] = useState({});
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsError, setContactsError] = useState('');
  const [pendingContactAction, setPendingContactAction] = useState(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    setContacts([]);
    setEligibility({});
    setContactsLoading(true);
    setContactsError('');

    const load = async () => {
      try {
        const data = await getTrustedContacts();
        if (!active) return;
        setContacts(data);
        if (data.length === 0) return;
        const result = await getTrustedContactChannelEligibility(data.map((contact) => contact.id));
        if (active) setEligibility(result);
      } catch (error) {
        if (active) setContactsError(error.message || 'Could not verify trusted-contact consent.');
      } finally {
        if (active) setContactsLoading(false);
      }
    };

    load();
    return () => { active = false; };
  }, [isOpen]);

  if (!isOpen) return null;

  const message = generateShareMessage(alert);
  const contactMessage = generateTrustedContactMessage(alert);

  const openContactComposer = async (contact, channel) => {
    const phone = normalizeE164Phone(contact.phone);
    if (!phone) {
      showToast.error('This contact needs a valid E.164 phone number.');
      return;
    }

    const actionKey = `${contact.id}:${channel}`;
    setPendingContactAction(actionKey);
    try {
      // Recheck on the click itself so a withdrawn or changed consent is not
      // trusted from the Share dialog's earlier snapshot.
      const latest = await getTrustedContactChannelEligibility([contact.id]);
      setEligibility((current) => ({ ...current, ...latest }));
      if (latest[contact.id]?.phone !== contact.phone || latest[contact.id]?.[channel] !== true) {
        showToast.error('This contact number or channel consent changed. Refresh the alert share dialog and check again.');
        return;
      }

      const url = channel === 'sms'
        ? createSmsComposeUrl(phone, contactMessage)
        : createWhatsAppComposeUrl(phone, contactMessage);
      window.location.href = url;
    } catch (error) {
      showToast.error(error.message || 'Could not verify contact consent.');
    } finally {
      setPendingContactAction(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" role="presentation">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6" role="dialog" aria-modal="true" aria-labelledby="share-alert-title">
        <h3 id="share-alert-title" className="text-lg font-bold text-gray-900 dark:text-white mb-2">Share Alert</h3>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
          Choose a trusted contact or share through another app.
        </p>

        <section className="mb-5 rounded-lg border border-gray-200 dark:border-gray-700 p-3">
          <h4 className="font-semibold text-gray-900 dark:text-white">Trusted contacts</h4>
          <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
            Contact-specific SMS and WhatsApp actions are enabled only when the server verifies that contact's consent for that channel and the current phone number. The contact-controlled consent invitation flow is not available yet, so contacts without an eligible consent record remain disabled. You will still review and send the message yourself; Zenca does not send it automatically or confirm delivery.
          </p>

          {contactsLoading && <p className="mt-3 text-sm text-gray-500">Verifying contact consent…</p>}
          {contactsError && <p className="mt-3 text-sm text-red-600" role="alert">{contactsError} Contact messaging actions are disabled.</p>}
          {!contactsLoading && !contactsError && contacts.length === 0 && (
            <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
              No trusted contacts yet. <Link to="/trusted-contacts" onClick={onClose} className="text-blue-600 underline">Add a contact</Link>.
            </p>
          )}

          <div className="mt-3 space-y-2">
            {contacts.map((contact) => {
              const phone = normalizeE164Phone(contact.phone);
              const smsConsent = getTrustedContactChannelConsent(contact, 'sms');
              const whatsappConsent = getTrustedContactChannelConsent(contact, 'whatsapp');
              const channelEligibility = eligibility[contact.id] || {};
              const phoneMatchesServer = channelEligibility.phone === contact.phone;
              const smsEligible = phone && phoneMatchesServer && channelEligibility.sms === true;
              const whatsappEligible = phone && phoneMatchesServer && channelEligibility.whatsapp === true;

              return (
                <div key={contact.id} className="rounded-md bg-gray-50 dark:bg-gray-900 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 dark:text-white truncate">{contact.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{contact.phone}</p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={() => openContactComposer(contact, 'sms')}
                        disabled={contactsLoading || Boolean(contactsError) || !smsEligible || pendingContactAction !== null}
                        className="rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                        aria-label={`Open SMS for ${contact.name}`}
                      >
                        {pendingContactAction === `${contact.id}:sms` ? 'Checking…' : 'SMS'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openContactComposer(contact, 'whatsapp')}
                        disabled={contactsLoading || Boolean(contactsError) || !whatsappEligible || pendingContactAction !== null}
                        className="rounded-md bg-green-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                        aria-label={`Open WhatsApp for ${contact.name}`}
                      >
                        {pendingContactAction === `${contact.id}:whatsapp` ? 'Checking…' : 'WhatsApp'}
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                    <span>SMS consent: {smsConsent.label}</span>
                    <span>WhatsApp consent: {whatsappConsent.label}</span>
                  </div>
                  {!phone && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">A valid E.164 phone number is required.</p>}
                </div>
              );
            })}
          </div>
        </section>

        <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
          General share options are user-directed sharing tools. They do not represent private-contact consent or message delivery.
        </p>
        <div className="grid grid-cols-2 gap-3 mb-4">
          <button
            onClick={() => shareViaWhatsApp(message)}
            className="bg-green-500 hover:bg-green-600 text-white py-2 px-4 rounded-lg flex items-center justify-center gap-2"
          >
            <span>💬</span> WhatsApp
          </button>
          <button
            onClick={() => shareViaTwitter(message)}
            className="bg-blue-400 hover:bg-blue-500 text-white py-2 px-4 rounded-lg flex items-center justify-center gap-2"
          >
            <span>🐦</span> Twitter
          </button>
          <button
            onClick={() => shareViaFacebook(message)}
            className="bg-blue-600 hover:bg-blue-700 text-white py-2 px-4 rounded-lg flex items-center justify-center gap-2"
          >
            <span>📘</span> Facebook
          </button>
          <button
            onClick={() => shareViaTelegram(message)}
            className="bg-blue-500 hover:bg-blue-600 text-white py-2 px-4 rounded-lg flex items-center justify-center gap-2"
          >
            <span>📲</span> Telegram
          </button>
          <button
            onClick={() => copyToClipboard(message)}
            className="bg-gray-500 hover:bg-gray-600 text-white py-2 px-4 rounded-lg flex items-center justify-center gap-2 col-span-2"
          >
            <span>📋</span> Copy Message
          </button>
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => shareViaNative(message)}
            className="flex-1 bg-primary hover:bg-red-700 text-white py-2 px-4 rounded-lg"
          >
            📤 Share via...
          </button>
          <button
            onClick={onClose}
            className="flex-1 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 py-2 px-4 rounded-lg"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
