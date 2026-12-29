import React, { useState, useEffect, useCallback } from 'react';
import {
  getTrustedContacts,
  addTrustedContact,
  updateTrustedContact,
  deleteTrustedContact,
} from '../services/trustedContacts';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';
import { getTrustedContactChannelConsent, getTrustedContactChannelVerification, isE164PhoneNumber } from '../services/trustedContactConsent';
import { createTrustedContactConsentInvite } from '../services/trustedContactConsentApi';

export default function TrustedContacts() {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [consentInviteLinks, setConsentInviteLinks] = useState({});
  const [creatingInviteKey, setCreatingInviteKey] = useState(null);

  const loadContacts = useCallback(async () => {
    try {
      const data = await getTrustedContacts();
      setContacts(data);
    } catch (error) {
      showToast.error(error.message || 'Could not load trusted contacts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadContacts(); }, [loadContacts]);

  const resetForm = () => {
    setName('');
    setPhone('');
    setRelationship('');
    setIsPrimary(false);
    setEditingId(null);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!name.trim() || !phone.trim()) {
      showToast.error('Name and phone are required.');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await updateTrustedContact(editingId, name, phone, relationship, isPrimary);
        setConsentInviteLinks((current) => {
          const next = { ...current };
          delete next[`${editingId}:sms`];
          delete next[`${editingId}:whatsapp`];
          return next;
        });
        showToast.success('Contact updated.');
      } else {
        await addTrustedContact(name, phone, relationship, isPrimary);
        showToast.success('Contact added.');
      }
      resetForm();
      await loadContacts();
    } catch (error) {
      showToast.error(error.message || 'Could not save contact.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this trusted contact?')) return;
    setDeletingId(id);
    try {
      await deleteTrustedContact(id);
      setContacts((current) => current.filter((contact) => contact.id !== id));
      setConsentInviteLinks((current) => {
        const next = { ...current };
        delete next[`${id}:sms`];
        delete next[`${id}:whatsapp`];
        return next;
      });
      if (editingId === id) resetForm();
      showToast.success('Contact deleted.');
    } catch (error) {
      showToast.error(error.message || 'Could not delete contact.');
    } finally {
      setDeletingId(null);
    }
  };

  const editContact = (contact) => {
    setName(contact.name);
    setPhone(contact.phone);
    setRelationship(contact.relationship || '');
    setIsPrimary(Boolean(contact.is_primary));
    setEditingId(contact.id);
  };

  const handleCreateConsentInvite = async (contact, channel) => {
    if (!isE164PhoneNumber(contact.phone)) {
      showToast.error('Use a valid E.164 phone number before creating a consent link.');
      return;
    }
    const key = `${contact.id}:${channel}`;
    setCreatingInviteKey(key);
    try {
      const invite = await createTrustedContactConsentInvite(contact.id, channel);
      setConsentInviteLinks((current) => ({ ...current, [key]: invite }));
      await loadContacts();
      showToast.success(`Consent link created. Share it with ${contact.name} yourself; Zenca did not send a message.`);
    } catch (error) {
      showToast.error(error.message || 'Could not create the consent link.');
    } finally {
      setCreatingInviteKey(null);
    }
  };

  const handleCopyConsentInvite = async (url) => {
    if (!navigator.clipboard?.writeText) {
      showToast.error('Clipboard access is unavailable. Select the link and copy it manually.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast.success('Consent link copied.');
    } catch {
      showToast.error('Could not copy the link. Select it and copy manually.');
    }
  };

  if (loading) return <ZencaLoader size="sm" />;

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Trusted Contacts</h1>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        These contacts are attached to your signed-in account, not just one device. You can choose one primary contact. SMS and WhatsApp alerts stay disabled until each contact personally opts in and channel ownership is provider-verified.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 bg-white dark:bg-gray-800 p-4 rounded-lg shadow space-y-3">
        <div>
          <label htmlFor="trustedName" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Name *</label>
          <input id="trustedName" type="text" maxLength={120} autoComplete="name" placeholder="Contact name" className="mt-1 w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={name} onChange={(event) => setName(event.target.value)} required />
        </div>
        <div>
          <label htmlFor="trustedPhone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Phone number *</label>
          <input id="trustedPhone" type="tel" maxLength={32} autoComplete="tel" placeholder="+2348012345678" className="mt-1 w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={phone} onChange={(event) => setPhone(event.target.value)} required />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Use international E.164 format for future messaging consent. Zenca will not guess a country code.</p>
        </div>
        <div>
          <label htmlFor="trustedRelationship" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Relationship</label>
          <input id="trustedRelationship" type="text" maxLength={80} placeholder="Family, friend, colleague…" className="mt-1 w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={relationship} onChange={(event) => setRelationship(event.target.value)} />
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={isPrimary} onChange={(event) => setIsPrimary(event.target.checked)} />
          <span className="text-sm text-gray-700 dark:text-gray-300">Set as primary contact</span>
        </label>
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className="bg-primary hover:bg-red-700 text-white px-4 py-2 rounded-md disabled:opacity-50">
            {saving ? 'Saving…' : editingId ? 'Update contact' : 'Add contact'}
          </button>
          {editingId && <button type="button" disabled={saving} className="text-sm text-gray-500" onClick={resetForm}>Cancel</button>}
        </div>
      </form>
      <div className="mt-6 space-y-2">
        <div className="flex justify-end">
          <button type="button" onClick={loadContacts} className="text-xs text-blue-600 hover:underline">Refresh consent status</button>
        </div>
        {contacts.map((contact) => (
          <div key={contact.id} className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow flex justify-between items-center gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 dark:text-white break-words">{contact.name} {contact.is_primary && <span className="text-xs text-green-700 dark:text-green-300">(Primary)</span>}</p>
              <p className="text-sm text-gray-500 dark:text-gray-400">{contact.phone}</p>
              {contact.relationship && <p className="text-xs text-gray-400 dark:text-gray-500">{contact.relationship}</p>}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400" aria-label="Emergency message consent status">
                <span>SMS: {getTrustedContactChannelConsent(contact, 'sms').label}</span>
                <span>WhatsApp: {getTrustedContactChannelConsent(contact, 'whatsapp').label}</span>
              </div>
              {!isE164PhoneNumber(contact.phone) && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Use international E.164 format before requesting messaging consent.</p>}
              <div className="mt-1 text-xs text-gray-500 dark:text-gray-400" aria-label="Phone ownership verification status">
                Phone verification: SMS {getTrustedContactChannelVerification(contact, 'sms').label}; WhatsApp {getTrustedContactChannelVerification(contact, 'whatsapp').label}.
              </div>
              <div className="mt-3 space-y-2 border-t border-gray-100 dark:border-gray-700 pt-2">
                {['sms', 'whatsapp'].map((channel) => {
                  const key = `${contact.id}:${channel}`;
                  const consent = getTrustedContactChannelConsent(contact, channel);
                  const invite = consentInviteLinks[key];
                  const canCreate = isE164PhoneNumber(contact.phone) && consent.status !== 'consented';
                  return (
                    <div key={channel} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium text-gray-600 dark:text-gray-300">{channel.toUpperCase()}: {consent.label}</span>
                        <button
                          type="button"
                          disabled={!canCreate || creatingInviteKey === key}
                          onClick={() => handleCreateConsentInvite(contact, channel)}
                          className="text-blue-600 hover:underline disabled:opacity-40 disabled:no-underline"
                        >
                          {creatingInviteKey === key ? 'Creating…' : consent.status === 'consented' ? 'Already opted in' : `Create ${channel.toUpperCase()} consent link`}
                        </button>
                      </div>
                      {invite && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            aria-label={`${channel} consent invitation link`}
                            value={invite.url}
                            onFocus={(event) => event.target.select()}
                            className="min-w-0 flex-1 rounded border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 p-1 text-xs text-gray-600 dark:text-gray-200"
                          />
                          <button type="button" onClick={() => handleCopyConsentInvite(invite.url)} className="text-xs text-blue-600 hover:underline">Copy</button>
                          <p className="w-full text-xs text-gray-500 dark:text-gray-400">Accept or decline by {new Date(invite.expires_at).toLocaleString()}. The original link remains usable for withdrawal after acceptance.</p>
                        </div>
                      )}
                    </div>
                  );
                })}
                <p className="text-xs text-gray-500 dark:text-gray-400">Share the consent link yourself. Zenca does not send messages or OTPs in this phase; consent alone is not enough to enable delivery.</p>
              </div>
            </div>
            <div className="flex gap-3 shrink-0">
              <button type="button" onClick={() => editContact(contact)} className="text-blue-600 hover:underline text-sm">Edit</button>
              <button type="button" disabled={deletingId === contact.id} onClick={() => handleDelete(contact.id)} className="text-red-600 hover:underline text-sm disabled:opacity-50">
                {deletingId === contact.id ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        ))}
        {contacts.length === 0 && <p className="text-gray-500 dark:text-gray-400">No trusted contacts added yet.</p>}
      </div>
    </div>
  );
}
