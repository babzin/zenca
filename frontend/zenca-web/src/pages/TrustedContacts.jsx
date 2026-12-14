import React, { useState, useEffect } from 'react';
import { supabase } from '../services/supabase';
import { getDeviceUUID } from '../services/device';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';

export default function TrustedContacts() {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deviceUuid, setDeviceUuid] = useState(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const loadContacts = async () => {
    try {
      const uuid = deviceUuid || await getDeviceUUID();
      setDeviceUuid(uuid);
      const { data, error } = await supabase
        .from('trusted_contacts')
        .select('*')
        .eq('device_uuid', uuid)
        .order('is_primary', { ascending: false });
      if (error) throw error;
      setContacts(data || []);
    } catch (error) {
      showToast.error('Could not load trusted contacts.');
      console.error('Failed to load trusted contacts:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadContacts(); }, []);

  const resetForm = () => {
    setName('');
    setPhone('');
    setRelationship('');
    setIsPrimary(false);
    setEditingId(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      showToast.error('Name and phone are required.');
      return;
    }
    try {
      const uuid = deviceUuid || await getDeviceUUID();
      setDeviceUuid(uuid);
      if (editingId) {
        const { error } = await supabase
          .from('trusted_contacts')
          .update({ name: name.trim(), phone: phone.trim(), relationship, is_primary: isPrimary })
          .eq('id', editingId)
          .eq('device_uuid', uuid);
        if (error) throw error;
        showToast.success('Contact updated.');
      } else {
        const { error } = await supabase.from('trusted_contacts').insert({
          device_uuid: uuid,
          name: name.trim(),
          phone: phone.trim(),
          relationship,
          is_primary: isPrimary,
        });
        if (error) throw error;
        showToast.success('Contact added.');
      }
      resetForm();
      await loadContacts();
    } catch (error) {
      showToast.error(error.message || 'Could not save contact.');
    }
  };

  const deleteContact = async (id) => {
    if (!deviceUuid || !window.confirm('Delete this contact?')) return;
    try {
      const { error } = await supabase
        .from('trusted_contacts')
        .delete()
        .eq('id', id)
        .eq('device_uuid', deviceUuid);
      if (error) throw error;
      await loadContacts();
      showToast.success('Contact deleted.');
    } catch (error) {
      showToast.error(error.message || 'Could not delete contact.');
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
      <form onSubmit={handleSubmit} className="mt-4 bg-white dark:bg-gray-800 p-4 rounded-lg shadow space-y-3">
        <input type="text" placeholder="Name" className="w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={name} onChange={(e) => setName(e.target.value)} required />
        <input type="tel" placeholder="Phone Number" className="w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <input type="text" placeholder="Relationship (e.g., Family, Friend)" className="w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={relationship} onChange={(e) => setRelationship(e.target.value)} />
        <label className="flex items-center space-x-2">
          <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
          <span className="text-gray-700 dark:text-gray-300">Set as primary</span>
        </label>
        <button type="submit" className="bg-primary hover:bg-red-700 text-white px-4 py-2 rounded-md">
          {editingId ? 'Update' : 'Add'} Contact
        </button>
        {editingId && <button type="button" className="ml-2 text-sm text-gray-500" onClick={resetForm}>Cancel</button>}
      </form>
      <div className="mt-6 space-y-2">
        {contacts.map(contact => (
          <div key={contact.id} className="bg-white dark:bg-gray-800 p-3 rounded-lg shadow flex justify-between items-center">
            <div>
              <p className="font-semibold text-gray-900 dark:text-white">{contact.name}</p>
              <p className="text-sm text-gray-500 dark:text-gray-400">{contact.phone} {contact.is_primary && '(Primary)'}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500">{contact.relationship}</p>
            </div>
            <div className="space-x-2">
              <button onClick={() => editContact(contact)} className="text-blue-600 hover:underline text-sm">Edit</button>
              <button onClick={() => deleteContact(contact.id)} className="text-red-600 hover:underline text-sm">Delete</button>
            </div>
          </div>
        ))}
        {contacts.length === 0 && <p className="text-gray-500 dark:text-gray-400">No contacts added yet.</p>}
      </div>
    </div>
  );
}