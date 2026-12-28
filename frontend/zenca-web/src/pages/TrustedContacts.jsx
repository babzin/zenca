import React, { useState, useEffect, useCallback } from 'react';
import {
  getTrustedContacts,
  addTrustedContact,
  updateTrustedContact,
  deleteTrustedContact,
} from '../services/trustedContacts';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';
import { getTrustedContactChannelConsent, isE164PhoneNumber } from '../services/trustedContactConsent';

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

  if (loading) return <ZencaLoader size="sm" />;

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Trusted Contacts</h1>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        These contacts are attached to your signed-in account, not just one device. You can choose one primary contact. SMS and WhatsApp alerts stay disabled until each contact personally opts in.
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
