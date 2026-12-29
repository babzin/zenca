import React, { useCallback, useEffect, useState } from 'react';
import { submitTrustedContactConsentDecision, submitTrustedContactChannelVerification } from '../services/trustedContactConsentApi';
import { showToast } from '../utils/toast';

function readTokenFromFragment() {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = params.get('token') || '';
  // Keep the bearer token out of the visible address bar and subsequent referrers.
  window.history.replaceState(null, '', window.location.pathname);
  return token;
}

function channelName(channel) {
  return channel === 'whatsapp' ? 'WhatsApp' : 'SMS';
}

export default function TrustedContactConsent() {
  const [token] = useState(readTokenFromFragment);
  const [invite, setInvite] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationCode, setVerificationCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [channelVerified, setChannelVerified] = useState(false);

  const loadInvite = useCallback(async () => {
    if (!token) {
      setError('This consent link is missing or invalid.');
      setLoading(false);
      return;
    }
    try {
      const result = await submitTrustedContactConsentDecision(token, 'preview');
      setInvite(result.invite || null);
      setError(result.invite ? '' : 'This consent invitation is unavailable.');
    } catch (requestError) {
      setError(requestError.message || 'This consent invitation is unavailable.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let active = true;
    if (!token) {
      setError('This consent link is missing or invalid.');
      setLoading(false);
      return undefined;
    }
    submitTrustedContactConsentDecision(token, 'preview')
      .then((result) => {
        if (!active) return;
        setInvite(result.invite || null);
        if (!result.invite) setError('This consent invitation is unavailable.');
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'This consent invitation is unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [token]);

  const decide = async (action) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const result = await submitTrustedContactConsentDecision(token, action);
      showToast.success(
        action === 'accept' ? 'Your consent has been recorded.'
          : action === 'decline' ? 'Your decision has been recorded.'
            : 'Your consent has been withdrawn.'
      );
      if (result.status) {
        setInvite((current) => ({
          ...current,
          status: result.status,
          can_accept: false,
          can_decline: false,
          can_withdraw: result.status === 'consented',
        }));
      } else {
        await loadInvite();
      }
    } catch (requestError) {
      showToast.error(requestError.message || 'Could not save your decision.');
      await loadInvite();
    } finally {
      setSubmitting(false);
    }
  };

  const startVerification = async () => {
    if (verificationBusy) return;
    setVerificationBusy(true);
    try {
      const result = await submitTrustedContactChannelVerification(token, 'start');
      setCodeSent(true);
      showToast.success(result.message || 'Verification code sent.');
    } catch (requestError) {
      showToast.error(requestError.message || 'Could not send a verification code.');
    } finally {
      setVerificationBusy(false);
    }
  };

  const checkVerification = async () => {
    if (verificationBusy) return;
    setVerificationBusy(true);
    try {
      await submitTrustedContactChannelVerification(token, 'check', verificationCode);
      setChannelVerified(true);
      setVerificationCode('');
      showToast.success('Phone channel verified successfully.');
      await loadInvite();
    } catch (requestError) {
      showToast.error(requestError.message || 'The code could not be verified.');
    } finally {
      setVerificationBusy(false);
    }
  };

  const channel = invite?.channel;
  const name = channelName(channel);

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950 px-4 py-10">
      <section className="mx-auto max-w-xl rounded-xl bg-white dark:bg-gray-900 p-6 shadow-lg">
        <p className="text-sm font-semibold uppercase tracking-wide text-primary">Zenca contact preferences</p>
        <h1 className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">Emergency message consent</h1>

        {loading ? (
          <p className="mt-5 text-sm text-gray-600 dark:text-gray-300" role="status">Checking this invitation…</p>
        ) : error ? (
          <p className="mt-5 rounded-md bg-red-50 dark:bg-red-950 p-3 text-sm text-red-700 dark:text-red-200" role="alert">{error}</p>
        ) : invite ? (
          <>
            <div className="mt-5 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
              <p className="text-sm text-gray-700 dark:text-gray-200">
                A Zenca user has added a trusted-contact number <strong>{invite.phone_masked}</strong> and is asking whether you agree to receive emergency SOS notifications through <strong>{name}</strong>.
              </p>
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                This choice applies only to {name}. SMS consent does not grant WhatsApp consent, and WhatsApp consent does not grant SMS consent.
              </p>
            </div>

            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-200">
              <p>Before deciding, please note:</p>
              <ul className="list-disc pl-5 space-y-1">
                <li>Messages are intended for emergency SOS notifications only, not marketing.</li>
                <li>Standard carrier or data charges may apply.</li>
                <li>Consent is voluntary. If you agree, you can withdraw later using the original invitation link.</li>
                <li>This link does not independently verify who owns the phone number. Only agree if you recognize the request and want alerts for the number shown.</li>
                <li>SMS and WhatsApp delivery are not active in this version of Zenca. Accepting records your preference; it does not send a message or activate a provider.</li>
              </ul>
            </div>

            {(invite.status === 'pending' || invite.status === 'consented') && (
              <section className="mt-6 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 p-4">
                <h2 className="font-semibold text-gray-900 dark:text-white">Verify this phone number</h2>
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-200">
                  Confirm that you can receive a one-time code on the number ending {invite.phone_masked?.slice(-4)} through {name}. This is separate from your consent decision.
                </p>
                {channelVerified ? (
                  <p className="mt-3 rounded-md bg-green-100 dark:bg-green-900 p-3 text-sm text-green-800 dark:text-green-200" role="status">
                    This {name} channel is verified. Your consent preference remains separate and can still be withdrawn.
                  </p>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={verificationBusy}
                      onClick={startVerification}
                      className="mt-3 w-full rounded-md border border-blue-300 dark:border-blue-700 px-4 py-3 font-semibold text-blue-800 dark:text-blue-200 disabled:opacity-50"
                    >
                      {verificationBusy ? 'Please wait…' : codeSent ? 'Send another code' : `Send ${name} verification code`}
                    </button>
                    {codeSent && (
                      <div className="mt-3 space-y-2">
                        <label htmlFor="channel-verification-code" className="block text-sm font-medium text-gray-800 dark:text-gray-100">One-time verification code</label>
                        <input
                          id="channel-verification-code"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]{4,10}"
                          maxLength={10}
                          value={verificationCode}
                          onChange={(event) => setVerificationCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 10))}
                          className="w-full rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-3 text-gray-900 dark:text-white"
                          aria-describedby="channel-verification-help"
                        />
                        <p id="channel-verification-help" className="text-xs text-gray-600 dark:text-gray-300">Enter the code received on the number shown in this invitation. Never share it with the Zenca account owner.</p>
                        <button
                          type="button"
                          disabled={verificationBusy || !/^\d{4,10}$/.test(verificationCode)}
                          onClick={checkVerification}
                          className="w-full rounded-md bg-primary px-4 py-3 font-semibold text-white disabled:opacity-50"
                        >
                          {verificationBusy ? 'Checking…' : 'Verify phone number'}
                        </button>
                      </div>
                    )}
                  </>
                )}
                <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">
                  Provider verification is available only when Zenca has valid server-side Twilio Verify credentials. No code or phone number is saved in this page's browser storage.
                </p>
              </section>
            )}

            {invite.status === 'pending' && invite.can_accept && (
              <div className="mt-6 flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => decide('accept')}
                  className="flex-1 rounded-md bg-primary px-4 py-3 font-semibold text-white disabled:opacity-50"
                >
                  {submitting ? 'Saving…' : `I agree to ${name} alerts`}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => decide('decline')}
                  className="flex-1 rounded-md border border-gray-300 dark:border-gray-600 px-4 py-3 font-semibold text-gray-700 dark:text-gray-200 disabled:opacity-50"
                >
                  I do not agree
                </button>
              </div>
            )}

            {invite.status === 'consented' && (
              <div className="mt-6 space-y-3">
                <p className="rounded-md bg-green-50 dark:bg-green-950 p-3 text-sm text-green-800 dark:text-green-200" role="status">
                  You have consented to {name} emergency notifications for this number.
                </p>
                <button
                  type="button"
                  disabled={submitting || !invite.can_withdraw}
                  onClick={() => decide('withdraw')}
                  className="w-full rounded-md border border-red-300 px-4 py-3 font-semibold text-red-700 dark:text-red-300 disabled:opacity-50"
                >
                  {submitting ? 'Saving…' : 'Withdraw consent'}
                </button>
                <p className="text-xs text-gray-500 dark:text-gray-400">Keep the original invitation message if you may want to withdraw later.</p>
              </div>
            )}

            {invite.status === 'declined' && (
              <p className="mt-6 rounded-md bg-gray-100 dark:bg-gray-800 p-3 text-sm text-gray-700 dark:text-gray-200" role="status">
                You declined this channel. No permission to send messages has been granted.
              </p>
            )}
            {invite.status === 'withdrawn' && (
              <p className="mt-6 rounded-md bg-gray-100 dark:bg-gray-800 p-3 text-sm text-gray-700 dark:text-gray-200" role="status">
                Your consent has been withdrawn. Future messages through this channel are blocked.
              </p>
            )}
            {invite.status === 'expired' && (
              <p className="mt-6 rounded-md bg-amber-50 dark:bg-amber-950 p-3 text-sm text-amber-800 dark:text-amber-200" role="status">
                This invitation expired. Ask the Zenca user to create a new consent link if you still want to decide.
              </p>
            )}
            {invite.status === 'invalidated' && (
              <p className="mt-6 rounded-md bg-amber-50 dark:bg-amber-950 p-3 text-sm text-amber-800 dark:text-amber-200" role="status">
                This invitation no longer matches the saved phone number and cannot be used.
              </p>
            )}
          </>
        ) : (
          <p className="mt-5 text-sm text-gray-600 dark:text-gray-300">This invitation is unavailable.</p>
        )}

        <p className="mt-8 border-t border-gray-200 dark:border-gray-700 pt-4 text-xs text-gray-500 dark:text-gray-400">
          If you were not expecting this invitation, you can decline it or close this page. Zenca does not contact emergency services directly.
        </p>
      </section>
    </main>
  );
}
