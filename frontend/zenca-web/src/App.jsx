import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import { RoleProvider } from './hooks/useRole';
import Layout from './components/Layout';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ForgotPassword from './pages/ForgotPassword';
import CitizenDashboard from './pages/CitizenDashboard';
import GuardianDashboard from './pages/GuardianDashboard';
import AdminDashboard from './pages/AdminDashboard';
import AlertDetail from './pages/AlertDetail';
import GuardianApplication from './pages/GuardianApplication';
import TrustedContacts from './pages/TrustedContacts';
import Settings from './pages/Settings';
import AgencySubscriptionScreen from './pages/AgencySubscriptionScreen';
import ProtectedRoute from './components/ProtectedRoute';
import { Toaster } from 'react-hot-toast';
import { useEffect } from 'react';
import { useAuth } from './hooks/useAuth';
import { isPushEnabledOnThisDevice, subscribeToForegroundNotifications, syncDeviceLocationIfGranted } from './services/notifications';
import { showToast } from './utils/toast';

function NativeSosBridge() {
  const navigate = useNavigate();
  const { user } = useAuth();

  useEffect(() => {
    const openCitizenSosPrompt = () => {
      globalThis.__ZencaNativeSosPending = true;
      navigate(user?.id ? '/citizen' : '/login');
    };

    window.addEventListener('zenca-native-sos-trigger', openCitizenSosPrompt);
    if (globalThis.__ZencaNativeSosPending === true) {
      navigate(user?.id ? '/citizen' : '/login');
    }

    return () => {
      window.removeEventListener('zenca-native-sos-trigger', openCitizenSosPrompt);
    };
  }, [navigate, user?.id]);

  return null;
}

function NotificationListener() {
  const { user } = useAuth();

  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    if (!user?.id || !isPushEnabledOnThisDevice()) return undefined;

    subscribeToForegroundNotifications((notification) => {
      showToast.info(notification.body || notification.title || 'You have a new Zenca update.');
    }).then((stop) => {
      if (active) unsubscribe = stop;
      else stop();
    }).catch((error) => {
      console.warn('Foreground notification listener is unavailable:', error.message);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !isPushEnabledOnThisDevice()
      || typeof Notification === 'undefined'
      || Notification.permission !== 'granted') return undefined;

    syncDeviceLocationIfGranted();
    const intervalId = window.setInterval(() => {
      syncDeviceLocationIfGranted();
    }, 5 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [user?.id]);

  return null;
}

export default function App() {
  return (
    <AuthProvider>
      <RoleProvider>
        <BrowserRouter>
          <NativeSosBridge />
          <NotificationListener />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/subscribe" element={<AgencySubscriptionScreen />} />
            <Route path="/" element={<Navigate to="/citizen" replace />} />
            <Route element={<Layout />}>
              <Route path="/citizen" element={<CitizenDashboard />} />
              <Route
                path="/guardian"
                element={(
                  <ProtectedRoute requiredRole="guardian">
                    <GuardianDashboard />
                  </ProtectedRoute>
                )}
              />
              <Route
                path="/admin"
                element={(
                  <ProtectedRoute requiredRole="admin" requiredStaffRole="platform_admin">
                    <AdminDashboard />
                  </ProtectedRoute>
                )}
              />
              <Route path="/alert/:id" element={<AlertDetail />} />
              <Route
                path="/guardian/apply"
                element={(
                  <ProtectedRoute requiredRole="citizen">
                    <GuardianApplication />
                  </ProtectedRoute>
                )}
              />
              <Route path="/contacts" element={<TrustedContacts />} />
              <Route path="/settings" element={<Settings />} />
            </Route>
            <Route path="*" element={<Navigate to="/citizen" replace />} />
          </Routes>
          <Toaster
            position="top-center"
            toastOptions={{
              duration: 4000,
              style: {
                background: '#1f2937',
                color: '#fff',
                padding: '16px 24px',
                borderRadius: '12px',
                boxShadow: '0 10px 25px -5px rgba(0,0,0,0.3)',
              },
              success: { style: { background: '#10b981' } },
              error: { style: { background: '#d32f2f' } },
              loading: { style: { background: '#3b82f6' } },
            }}
          />
        </BrowserRouter>
      </RoleProvider>
    </AuthProvider>
  );
}
