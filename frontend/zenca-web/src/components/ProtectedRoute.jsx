import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useRole } from '../hooks/useRole';

export default function ProtectedRoute({ children, requiredRole, requiredStaffRole }) {
  const { user, loading } = useAuth();
  const { availableRoles, staffRole, roleLoading } = useRole();

  if (loading || roleLoading) {
    return (
      <div className="text-center py-8" role="status" aria-live="polite">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
        <span className="sr-only">Checking account permissions</span>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  // The active role selector is presentation state only. Access is based on
  // the roles fetched from RLS-protected records belonging to this user.
  if (requiredRole && !availableRoles.includes(requiredRole)) {
    return <Navigate to="/citizen" replace />;
  }
  if (requiredStaffRole && staffRole !== requiredStaffRole) {
    return <Navigate to="/citizen" replace />;
  }

  return children;
}
