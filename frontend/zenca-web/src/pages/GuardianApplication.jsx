import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import {
  applyGuardianWithInvite,
  getMyGuardianApplication,
  withdrawGuardianApplication,
} from '../services/guardians';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';

const initialForm = {
  fullName: '',
  phone: '',
  certification: 'first_aid',
  certificationId: '',
  insuranceProvider: '',
  insurancePolicy: '',
  ref1Name: '',
  ref1Phone: '',
  ref2Name: '',
  ref2Phone: '',
};

export default function GuardianApplication() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [form, setForm] = useState(initialForm);
  const [inviteToken, setInviteToken] = useState('');
  const [application, setApplication] = useState(null);
  const [pageLoading, setPageLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    let active = true;
    const loadApplication = async () => {
      if (!user?.id || user.is_anonymous === true) {
        setPageLoading(false);
        return;
      }
      try {
        const current = await getMyGuardianApplication();
        if (active) setApplication(current);
      } catch (error) {
        if (active) showToast.error(error.message || 'Could not load your application status.');
      } finally {
        if (active) setPageLoading(false);
      }
    };
    loadApplication();
    return () => { active = false; };
  }, [user?.id, user?.is_anonymous]);

  const handleChange = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!user || user.is_anonymous === true) {
      showToast.error('Secure your guest account before applying.');
      return;
    }
    if (!inviteToken.trim()) {
      showToast.error('Enter a valid guardian invitation token.');
      return;
    }

    setSubmitting(true);
    try {
      await applyGuardianWithInvite(form, inviteToken.trim());
      showToast.success('Application submitted. It is now awaiting administrator review.');
      const current = await getMyGuardianApplication();
      setApplication(current);
      setInviteToken('');
      setForm(initialForm);
    } catch (error) {
      showToast.error(error.message || 'Could not submit the application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    if (!application?.id || !window.confirm('Withdraw this pending application?')) return;
    setWithdrawing(true);
    try {
      await withdrawGuardianApplication(application.id);
      setApplication((current) => current ? { ...current, status: 'withdrawn' } : current);
      showToast.success('Application withdrawn.');
    } catch (error) {
      showToast.error(error.message || 'Could not withdraw the application.');
    } finally {
      setWithdrawing(false);
    }
  };

  if (pageLoading) return <ZencaLoader size="lg" />;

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

  if (!user.email_confirmed_at) {
    return (
      <div className="max-w-2xl mx-auto rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Verify your email first</h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
          Guardian applications require a confirmed email address. Complete the verification link sent to your account, then return here.
        </p>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Account: {user.email || 'No email linked'}</p>
        <Link to="/settings" className="mt-4 inline-flex rounded-md bg-primary px-4 py-2 text-white font-medium">Open account settings</Link>
      </div>
    );
  }

  if (application?.status === 'approved' && application.guardian_profile?.is_verified === true && !application.guardian_profile?.revoked_at) {
    return (
      <div className="max-w-2xl mx-auto rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Guardian application approved</h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Your guardian profile is active. You can open your dashboard to manage availability and assigned alerts.</p>
        <Link to="/guardian" className="mt-4 inline-flex rounded-md bg-primary px-4 py-2 text-white font-medium">Open Guardian Dashboard</Link>
      </div>
    );
  }

  if (application?.status === 'pending') {
    return (
      <div className="max-w-2xl mx-auto rounded-lg bg-white dark:bg-gray-800 p-6 shadow">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Application under review</h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Submitted {new Date(application.created_at).toLocaleString()}.</p>
        <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">Your application is pending administrator review. You cannot submit another application while this one is pending.</p>
        <button type="button" disabled={withdrawing} onClick={handleWithdraw} className="mt-4 rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-50">
          {withdrawing ? 'Withdrawing...' : 'Withdraw application'}
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Apply to be a Guardian</h1>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
        A valid invitation is required. Apply only if you meet the applicable adult-age and guardian eligibility requirements. Your invitation should have been issued after verification through an approved, protected process; your application will still be reviewed before access is granted.
      </p>
      {application?.status === 'rejected' && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          Your previous application was not approved. You may submit a new application with a new invitation.
          {application.review_notes && <p className="mt-2">Review note: {application.review_notes}</p>}
        </div>
      )}

      {application?.status === 'approved' && application.guardian_profile?.revoked_at && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          Your previous guardian access has been revoked. You cannot respond to alerts; a new invitation and review are required before access can be restored.
          {application.guardian_profile.revocation_reason && <p className="mt-2">Reason: {application.guardian_profile.revocation_reason}</p>}
        </div>
      )}
      {application?.status === 'withdrawn' && (
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">Your previous application was withdrawn. You may submit a new application with a new invitation.</p>
      )}

      <form onSubmit={handleSubmit} className="mt-4 space-y-4 bg-white dark:bg-gray-800 p-5 rounded-lg shadow">
        <div>
          <label htmlFor="inviteToken" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Invitation token *</label>
          <input id="inviteToken" type="text" autoComplete="off" required maxLength={256} value={inviteToken} onChange={(event) => setInviteToken(event.target.value)} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 font-mono dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="fullName" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Full name *</label>
          <input id="fullName" type="text" name="fullName" required maxLength={160} autoComplete="name" value={form.fullName} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Phone *</label>
          <input id="phone" type="tel" name="phone" required maxLength={32} autoComplete="tel" value={form.phone} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="certification" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Certification type</label>
          <select id="certification" name="certification" value={form.certification} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white">
            <option value="first_aid">First aid</option>
            <option value="off_duty_medic">Off-duty medic</option>
            <option value="police">Police</option>
            <option value="security">Security</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div>
          <label htmlFor="certificationId" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Certification reference</label>
          <input id="certificationId" type="text" name="certificationId" maxLength={120} value={form.certificationId} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="insuranceProvider" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Insurance provider (optional)</label>
          <input id="insuranceProvider" type="text" name="insuranceProvider" maxLength={160} value={form.insuranceProvider} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="insurancePolicy" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Insurance policy reference (optional)</label>
          <input id="insurancePolicy" type="text" name="insurancePolicy" maxLength={120} value={form.insurancePolicy} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="ref1Name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 1 name</label>
          <input id="ref1Name" type="text" name="ref1Name" maxLength={160} value={form.ref1Name} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="ref1Phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 1 phone</label>
          <input id="ref1Phone" type="tel" name="ref1Phone" maxLength={32} value={form.ref1Phone} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="ref2Name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 2 name</label>
          <input id="ref2Name" type="text" name="ref2Name" maxLength={160} value={form.ref2Name} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <div>
          <label htmlFor="ref2Phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reference 2 phone</label>
          <input id="ref2Phone" type="tel" name="ref2Phone" maxLength={32} value={form.ref2Phone} onChange={handleChange} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
        </div>
        <button type="submit" disabled={submitting} className="w-full bg-primary hover:bg-red-700 text-white font-bold py-2 px-4 rounded-md disabled:opacity-50">
          {submitting ? 'Submitting...' : 'Submit application'}
        </button>
      </form>
    </div>
  );
}
