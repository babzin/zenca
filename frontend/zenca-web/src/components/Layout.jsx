import React from 'react';
import { Outlet, Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useRole } from '../hooks/useRole';
import RoleSwitcher from './RoleSwitcher';
import { showToast } from '../utils/toast';

export default function Layout() {
  const {
    user,
    logout,
    deviceReady,
    deviceError,
    deviceRegistering,
    retryDeviceRegistration,
  } = useAuth();
  const { role } = useRole();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/login');
    } catch (error) {
      showToast.error(error.message || 'Could not sign out safely.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-900">
      <header className="bg-white dark:bg-gray-800 shadow-sm border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex justify-between items-center h-16">
          <div className="flex items-center space-x-4">
            <Link to="/" className="text-2xl font-bold text-primary">Zenca</Link>
            <span className="text-sm text-gray-500 dark:text-gray-400">| {role}</span>
            <Link to="/safety" className="text-sm font-medium text-primary hover:underline">Safety alerts</Link>
          </div>
          <div className="flex items-center space-x-4">
            <RoleSwitcher />
            <span className="text-sm text-gray-700 dark:text-gray-300">
              {user?.is_anonymous ? 'Guest session' : user?.email}
            </span>
            {user?.is_anonymous ? (
              <Link to="/signup" className="text-sm text-primary hover:text-red-700 font-medium">
                Secure account
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleLogout}
                className="text-sm text-red-600 hover:text-red-800 font-medium"
              >
                Logout
              </button>
            )}
          </div>
        </div>
      </header>

      {!deviceReady && (
        <div className="w-full bg-amber-50 dark:bg-amber-950 border-b border-amber-200 dark:border-amber-800 px-4 py-3" role="alert">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">Device registration is incomplete</p>
              <p className="text-xs text-amber-800 dark:text-amber-300">
                {deviceError?.message || 'Server-backed alert actions may be unavailable until this device is registered.'}
              </p>
            </div>
            <button
              type="button"
              disabled={deviceRegistering}
              onClick={() => retryDeviceRegistration().catch(() => {})}
              className="self-start sm:self-auto rounded-md bg-amber-800 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {deviceRegistering ? 'Retrying...' : 'Retry registration'}
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <Outlet />
      </main>

      <footer className="bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 py-4">
        <div className="max-w-7xl mx-auto px-4 text-center text-sm text-gray-500 dark:text-gray-400">
          &copy; {new Date().getFullYear()} Zenca – Guardian Network. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
