import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../services/supabase';
import { getDeviceUUID } from '../services/device';
import { useAuth } from '../hooks/useAuth';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';

export default function GuardianApplication() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    certification: 'first_aid',
    certificationId: '',
    insuranceProvider: '',
    insurancePolicy: '',
    ref1Name: '',
    ref1Phone: '',
    ref2Name: '',
    ref2Phone: '',
  });
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setForm((current) => ({ ...current, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user || user.is_anonymous === true) {
      showToast.error('Secure your guest account before applying.');
      return;
    }

    setLoading(true);
    try {
      const device_uuid = await getDeviceUUID(user.id);
      const { error } = await supabase.from('guardian_applications').insert({
        device_uuid,
        full_name: form.fullName.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || user.email || null,
        certification: form.certification,
        certification_id: form.certificationId.trim() || null,
        insurance_provider: form.insuranceProvider.trim() || null,
        insurance_policy: form.insurancePolicy.trim() || null,
        ref1_name: form.ref1Name.trim() || null,
        ref1_phone: form.ref1Phone.trim() || null,
        ref2_name: form.ref2Name.trim() || null,
        ref2_phone: form.ref2Phone.trim() || null,
        status: 'pending',
      });
      if (error) throw error;
      showToast.success('Application submitted.');
      navigate('/citizen');
    } catch (err) {
      showToast.error(err.message || 'Could not submit the application.');
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <ZencaLoader size="lg" />;

  if (!user || user.is_anonymous === true) {
    return (
      <div className="max-w-2xl mx-auto rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Secure your account first</h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
          Guardian applications require a recoverable account. Link an email to your current guest profile before continuing.
        </p>
        <Link to="/signup" className="mt-4 inline-flex rounded-md bg-primary px-4 py-2 text-white font-medium">
          Secure account
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Apply to be a Guardian</h1>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
        Provide the information needed for an initial application. Do not enter national identity numbers here; identity verification will use a separate protected process if required.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <div>
          <label htmlFor="fullName" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Full Name *</label>
          <input id="fullName" type="text" name="fullName" required maxLength={160} autoComplete="name" className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.fullName} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Phone *</label>
          <input id="phone" type="tel" name="phone" required maxLength={32} autoComplete="tel" className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.phone} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Email</label>
          <input id="email" type="email" name="email" maxLength={254} autoComplete="email" className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.email} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="certification" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Certification</label>
          <select id="certification" name="certification" className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.certification} onChange={handleChange}>
            <option value="first_aid">First Aid</option>
            <option value="off_duty_medic">Off-duty Medic</option>
            <option value="police">Police</option>
            <option value="security">Security</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div>
          <label htmlFor="certificationId" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Certification ID</label>
          <input id="certificationId" type="text" name="certificationId" maxLength={120} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.certificationId} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="insuranceProvider" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Insurance Provider</label>
          <input id="insuranceProvider" type="text" name="insuranceProvider" maxLength={160} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.insuranceProvider} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="insurancePolicy" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Insurance Policy Number</label>
          <input id="insurancePolicy" type="text" name="insurancePolicy" maxLength={120} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.insurancePolicy} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="ref1Name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 1 Name</label>
          <input id="ref1Name" type="text" name="ref1Name" maxLength={160} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.ref1Name} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="ref1Phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 1 Phone</label>
          <input id="ref1Phone" type="tel" name="ref1Phone" maxLength={32} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.ref1Phone} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="ref2Name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 2 Name</label>
          <input id="ref2Name" type="text" name="ref2Name" maxLength={160} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.ref2Name} onChange={handleChange} />
        </div>
        <div>
          <label htmlFor="ref2Phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 2 Phone</label>
          <input id="ref2Phone" type="tel" name="ref2Phone" maxLength={32} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" value={form.ref2Phone} onChange={handleChange} />
        </div>
        <button type="submit" className="w-full bg-primary hover:bg-red-700 text-white font-bold py-2 px-4 rounded-md">
          Submit Application
        </button>
      </form>
    </div>
  );
}
