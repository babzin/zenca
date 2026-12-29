import React, { useEffect, useState } from 'react';
import { supabase } from '../services/supabase';
import { exportGuardiansCSV, exportApplicationsCSV } from '../services/admin';
import { showToast } from '../utils/toast';
import ZencaLoader from '../components/ZencaLoader';
import AdminDispatchHealth from './AdminDispatchHealth';

async function runAdminAction(action, payload = {}) {
  const { data, error } = await supabase.functions.invoke('guardian-admin', {
    body: { action, ...payload },
  });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  if (!data?.success) throw new Error('The administrator action could not be completed.');
  return data;
}

function inviteStatus(invite) {
  if (invite.used_at) return 'Used';
  if (invite.revoked_at) return 'Revoked';
  if (new Date(invite.expires_at).getTime() <= Date.now()) return 'Expired';
  return 'Active';
}

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState('guardians');
  const [guardians, setGuardians] = useState([]);
  const [applications, setApplications] = useState([]);
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [eligibilityConfirmed, setEligibilityConfirmed] = useState(false);
  const [verificationMethod, setVerificationMethod] = useState('approved_provider');
  const [verificationReference, setVerificationReference] = useState('');
  const [issuedTokens, setIssuedTokens] = useState([]);
  const [selectedApplication, setSelectedApplication] = useState(null);

  useEffect(() => {
    let active = true;
    const loadTab = async () => {
      setLoading(true);
      try {
        if (activeTab === 'guardians') {
          const data = await runAdminAction('list_guardians');
          if (active) setGuardians(data.guardians || []);
        } else if (activeTab === 'applications') {
          const data = await runAdminAction('list_applications');
          if (active) setApplications(data.applications || []);
        } else if (activeTab === 'invites') {
          const data = await runAdminAction('list_invites');
          if (active) setInvites(data.invites || []);
        }
      } catch (error) {
        if (active) showToast.error(error.message || 'Could not load administrator data.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadTab();
    return () => { active = false; };
  }, [activeTab]);

  const refreshGuardians = async () => {
    const data = await runAdminAction('list_guardians');
    setGuardians(data.guardians || []);
  };

  const refreshApplications = async () => {
    const data = await runAdminAction('list_applications');
    setApplications(data.applications || []);
  };

  const refreshInvites = async () => {
    const data = await runAdminAction('list_invites');
    setInvites(data.invites || []);
  };

  const generateInvites = async (event) => {
    event.preventDefault();
    if (!eligibilityConfirmed) {
      showToast.error('Confirm that the intended applicant meets the required adult and guardian eligibility criteria before issuing an invitation.');
      return;
    }
    if (!emailInput.trim()) {
      showToast.error('Enter the verified email address for the intended applicant.');
      return;
    }

    setActionLoading(true);
    try {
      const data = await runAdminAction('create_invites', {
        email: emailInput.trim() || null,
        count: 1,
        eligibility_confirmed: true,
        eligibility_verification_method: verificationMethod,
        eligibility_verification_reference: verificationReference.trim(),
      });
      setIssuedTokens(data.invites || []);
      setEmailInput('');
      setEligibilityConfirmed(false);
      setVerificationReference('');
      setVerificationMethod('approved_provider');
      await refreshInvites();
      showToast.success('Invitation created. Copy the token now; it will not be shown again.');
    } catch (error) {
      showToast.error(error.message || 'Could not create invitation.');
    } finally {
      setActionLoading(false);
    }
  };

  const copyInviteToken = async (token) => {
    try {
      await navigator.clipboard.writeText(token);
      showToast.success('Invitation token copied.');
    } catch {
      window.prompt('Copy this invitation token. It will not be shown again:', token);
    }
  };

  const revokeInvite = async (inviteId) => {
    if (!window.confirm('Revoke this unused invitation?')) return;
    setActionLoading(true);
    try {
      await runAdminAction('revoke_invite', { invite_id: inviteId });
      await refreshInvites();
      showToast.success('Invitation revoked.');
    } catch (error) {
      showToast.error(error.message || 'Could not revoke invitation.');
    } finally {
      setActionLoading(false);
    }
  };

  const reviewApplication = async (applicationId, decision) => {
    const question = decision === 'approved'
      ? 'Approve this guardian application? Confirm that the required eligibility and qualification checks have been completed.'
      : 'Reject this guardian application?';
    if (!window.confirm(question)) return;
    const reviewNotes = decision === 'rejected'
      ? (window.prompt('Optional review note (avoid sensitive identity details):') || '')
      : '';

    setActionLoading(true);
    try {
      await runAdminAction('review_application', {
        application_id: applicationId,
        decision,
        review_notes: reviewNotes,
      });
      await Promise.all([refreshApplications(), refreshGuardians()]);
      setSelectedApplication(null);
      showToast.success(decision === 'approved' ? 'Guardian application approved.' : 'Guardian application rejected.');
    } catch (error) {
      showToast.error(error.message || 'Could not review application.');
    } finally {
      setActionLoading(false);
    }
  };

  const revokeGuardian = async (guardianId) => {
    if (!window.confirm('Revoke this guardian profile and cancel its active assignments?')) return;
    const reason = window.prompt('Reason for revocation (optional):') || '';
    setActionLoading(true);
    try {
      await runAdminAction('revoke_guardian', { guardian_id: guardianId, reason });
      await refreshGuardians();
      showToast.success('Guardian access revoked.');
    } catch (error) {
      showToast.error(error.message || 'Could not revoke guardian access.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleExportGuardians = async () => {
    try {
      await exportGuardiansCSV(guardians);
      showToast.success('Guardians exported.');
    } catch (error) {
      showToast.error(error.message || 'Could not export guardians.');
    }
  };

  const handleExportApplications = async () => {
    try {
      await exportApplicationsCSV(applications);
      showToast.success('Applications exported.');
    } catch (error) {
      showToast.error(error.message || 'Could not export applications.');
    }
  };

  const tabs = ['guardians', 'applications', 'invites', 'dispatch'];

  return (
    <div className="max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Platform Administration</h1>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Guardian management and trusted-contact delivery operations.</p>

      <div className="border-b border-gray-200 dark:border-gray-700 mt-4">
        <nav className="-mb-px flex flex-wrap gap-6" aria-label="Administrator sections">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              aria-current={activeTab === tab ? 'page' : undefined}
              className={`py-2 px-1 border-b-2 font-medium text-sm ${
                activeTab === tab
                  ? 'border-primary text-primary'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              {tab.charAt(0).toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </nav>
      </div>

      {loading ? <div className="py-10"><ZencaLoader size="sm" /></div> : (
        <div className="mt-6">
          {activeTab === 'guardians' && (
            <section>
              <div className="flex justify-between items-center gap-3 mb-4">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Guardian profiles</h2>
                <button type="button" onClick={handleExportGuardians} disabled={actionLoading || guardians.length === 0} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-md text-sm disabled:opacity-50">
                  Export CSV
                </button>
              </div>
              <div className="overflow-x-auto bg-white dark:bg-gray-800 rounded-lg shadow">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead><tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Name</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Email</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Certification</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Reputation</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Action</th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                    {guardians.map((guardian) => (
                      <tr key={guardian.id}>
                        <td className="px-4 py-2 text-sm text-gray-900 dark:text-white">{guardian.full_name}</td>
                        <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{guardian.email || '—'}</td>
                        <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{guardian.certification || 'Other'}</td>
                        <td className="px-4 py-2 text-sm">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${guardian.revoked_at ? 'bg-red-100 text-red-800' : guardian.is_verified ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
                            {guardian.revoked_at ? 'Revoked' : guardian.is_verified ? (guardian.is_available ? 'Available' : 'Offline') : 'Unverified'}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{Number(guardian.reputation_score ?? 5).toFixed(1)}</td>
                        <td className="px-4 py-2 text-sm">
                          {guardian.is_verified && !guardian.revoked_at && (
                            <button type="button" disabled={actionLoading} onClick={() => revokeGuardian(guardian.id)} className="text-red-600 hover:underline disabled:opacity-50">Revoke</button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {guardians.length === 0 && <tr><td colSpan="6" className="px-4 py-6 text-center text-sm text-gray-500">No guardian profiles found.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'applications' && (
            <section>
              <div className="flex justify-between items-center gap-3 mb-4">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Guardian applications</h2>
                <button type="button" onClick={handleExportApplications} disabled={actionLoading || applications.length === 0} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-md text-sm disabled:opacity-50">
                  Export CSV
                </button>
              </div>
              {selectedApplication && (
                <div className="mb-4 rounded-lg bg-white dark:bg-gray-800 p-4 shadow">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{selectedApplication.full_name}</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400">{selectedApplication.email || 'No email'} · {selectedApplication.phone}</p>
                    </div>
                    <button type="button" onClick={() => setSelectedApplication(null)} className="text-sm text-gray-500 hover:underline">Close</button>
                  </div>
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                    <div><span className="font-semibold">Certification:</span> {selectedApplication.certification || 'Other'}</div>
                    <div><span className="font-semibold">Certification reference:</span> {selectedApplication.certification_id || 'Not supplied'}</div>
                    <div><span className="font-semibold">Insurance provider:</span> {selectedApplication.insurance_provider || 'Not supplied'}</div>
                    <div><span className="font-semibold">Insurance policy reference:</span> {selectedApplication.insurance_policy || 'Not supplied'}</div>
                    <div><span className="font-semibold">Reference 1:</span> {selectedApplication.ref1_name || 'Not supplied'} {selectedApplication.ref1_phone || ''}</div>
                    <div><span className="font-semibold">Reference 2:</span> {selectedApplication.ref2_name || 'Not supplied'} {selectedApplication.ref2_phone || ''}</div>
                    <div><span className="font-semibold">Submitted:</span> {new Date(selectedApplication.created_at).toLocaleString()}</div>
                    <div><span className="font-semibold">Status:</span> {selectedApplication.status}</div>
                  </div>
                  {selectedApplication.review_notes && <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">Review note: {selectedApplication.review_notes}</p>}
                  {selectedApplication.status === 'pending' && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button type="button" disabled={actionLoading} onClick={() => reviewApplication(selectedApplication.id, 'approved')} className="bg-green-600 hover:bg-green-700 text-white px-3 py-2 rounded-md text-sm disabled:opacity-50">Approve after verification</button>
                      <button type="button" disabled={actionLoading} onClick={() => reviewApplication(selectedApplication.id, 'rejected')} className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-md text-sm disabled:opacity-50">Reject</button>
                    </div>
                  )}
                </div>
              )}
              <div className="overflow-x-auto bg-white dark:bg-gray-800 rounded-lg shadow">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead><tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Applicant</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Email / Phone</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Certification</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                    {applications.map((application) => (
                      <tr key={application.id}>
                        <td className="px-4 py-2 text-sm text-gray-900 dark:text-white">{application.full_name}</td>
                        <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{application.email || '—'}<br />{application.phone}</td>
                        <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{application.certification || 'Other'}</td>
                        <td className="px-4 py-2 text-sm">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${application.status === 'pending' ? 'bg-yellow-100 text-yellow-800' : application.status === 'approved' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
                            {application.status}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-sm">
                          <button type="button" onClick={() => setSelectedApplication(application)} className="text-blue-600 hover:underline">Review details</button>
                        </td>
                      </tr>
                    ))}
                    {applications.length === 0 && <tr><td colSpan="5" className="px-4 py-6 text-center text-sm text-gray-500">No guardian applications found.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'dispatch' && <AdminDispatchHealth />}

          {activeTab === 'invites' && (
            <section>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Guardian invitations</h2>
              <div className="mt-4 bg-white dark:bg-gray-800 p-4 rounded-lg shadow">
                <p className="text-sm text-gray-600 dark:text-gray-300 mb-3">
                  Only issue one invitation per verified applicant email after completing the approved adult-age and guardian-eligibility checks. Tokens are stored as hashes and displayed only once.
                </p>
                <form onSubmit={generateInvites} className="space-y-3">
                  <div>
                    <label htmlFor="inviteEmail" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Verified applicant email *</label>
                    <input id="inviteEmail" type="email" required maxLength={254} value={emailInput} onChange={(event) => setEmailInput(event.target.value)} placeholder="applicant@example.com" className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
                  </div>
                  <div>
                    <label htmlFor="verificationMethod" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Verification method</label>
                    <select id="verificationMethod" value={verificationMethod} onChange={(event) => setVerificationMethod(event.target.value)} className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white">
                      <option value="approved_provider">Approved verification provider</option>
                      <option value="in_person_review">Authorized in-person review</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="verificationReference" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Verification reference</label>
                    <input id="verificationReference" type="text" minLength={6} maxLength={128} required value={verificationReference} onChange={(event) => setVerificationReference(event.target.value)} placeholder="Provider/reference ID (do not enter identity document numbers)" className="mt-1 block w-full border border-gray-300 dark:border-gray-600 rounded-md p-2 dark:bg-gray-700 dark:text-white" />
                  </div>
                  <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                    <input type="checkbox" checked={eligibilityConfirmed} onChange={(event) => setEligibilityConfirmed(event.target.checked)} className="mt-1" />
                    <span>I confirm that the intended applicant(s) meet the required adult-age and guardian eligibility criteria and that the verification reference above was checked through the selected approved process.</span>
                  </label>
                  <button type="submit" disabled={actionLoading || !eligibilityConfirmed} className="bg-primary hover:bg-red-700 text-white px-4 py-2 rounded-md disabled:opacity-50">
                    {actionLoading ? 'Creating…' : 'Create invitation'}
                  </button>
                </form>
              </div>

              {issuedTokens.length > 0 && (
                <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950 p-4">
                  <h3 className="font-semibold text-amber-900 dark:text-amber-100">Copy these tokens now</h3>
                  <p className="text-sm text-amber-800 dark:text-amber-200 mt-1">The full tokens are not stored and cannot be retrieved after you leave this screen.</p>
                  <div className="mt-3 space-y-2">
                    {issuedTokens.map((invite) => (
                      <div key={invite.id} className="flex flex-wrap items-center gap-2">
                        <code className="text-sm break-all text-amber-950 dark:text-amber-100">{invite.token}</code>
                        <button type="button" onClick={() => copyInviteToken(invite.token)} className="text-sm font-semibold text-amber-900 dark:text-amber-100 underline">Copy</button>
                      </div>
                    ))}
                  </div>
                  <button type="button" onClick={() => setIssuedTokens([])} className="mt-3 text-sm text-amber-900 dark:text-amber-100 underline">Hide tokens</button>
                </div>
              )}

              <div className="mt-4 overflow-x-auto bg-white dark:bg-gray-800 rounded-lg shadow">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                  <thead><tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Token prefix</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Email</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Verification</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Expires</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase">Action</th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                    {invites.map((invite) => {
                      const status = inviteStatus(invite);
                      return (
                        <tr key={invite.id}>
                          <td className="px-4 py-2 text-sm font-mono text-gray-900 dark:text-white">{invite.token_prefix}…</td>
                          <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{invite.email}</td>
                          <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{invite.eligibility_verification_method === 'approved_provider' ? 'Approved provider' : 'In-person review'}<br /><span className="text-xs">{invite.eligibility_verification_reference}</span><br /><span className="text-xs">{new Date(invite.eligibility_verified_at).toLocaleDateString()}</span></td>
                          <td className="px-4 py-2 text-sm">{status}</td>
                          <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">{new Date(invite.expires_at).toLocaleDateString()}</td>
                          <td className="px-4 py-2 text-sm">
                            {status === 'Active' && (
                              <button type="button" disabled={actionLoading} onClick={() => revokeInvite(invite.id)} className="text-red-600 hover:underline disabled:opacity-50">Revoke</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {invites.length === 0 && <tr><td colSpan="6" className="px-4 py-6 text-center text-sm text-gray-500">No invitations found.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
