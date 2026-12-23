import React, { createContext, useContext, useState, useEffect } from 'react';
import { useAuth } from './useAuth';
import { supabase } from '../services/supabase';

const RoleContext = createContext();
const DEFAULT_ROLE = 'citizen';

export const RoleProvider = ({ children }) => {
  const { user } = useAuth();
  const [role, setRole] = useState(DEFAULT_ROLE);
  const [availableRoles, setAvailableRoles] = useState([DEFAULT_ROLE]);
  const [staffRole, setStaffRole] = useState(null);
  const [agencyId, setAgencyId] = useState(null);
  const [roleLoading, setRoleLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const fetchRoles = async () => {
      setRoleLoading(true);
      if (!user) {
        setRole(DEFAULT_ROLE);
        setAvailableRoles([DEFAULT_ROLE]);
        setStaffRole(null);
        setAgencyId(null);
        setRoleLoading(false);
        return;
      }

      // Anonymous citizens never receive privileged UI roles.
      if (user.is_anonymous === true) {
        setRole(DEFAULT_ROLE);
        setAvailableRoles([DEFAULT_ROLE]);
        setStaffRole(null);
        setAgencyId(null);
        setRoleLoading(false);
        return;
      }

      const roles = [DEFAULT_ROLE];
      let nextStaffRole = null;
      let nextAgencyId = null;

      const [guardianResult, staffResult] = await Promise.all([
        supabase.from('guardians')
          .select('is_verified, revoked_at')
          .eq('user_id', user.id)
          .maybeSingle(),
        supabase.from('staff_members')
          .select('role, agency_id, is_active')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

      if (guardianResult.error && guardianResult.error.code !== 'PGRST116') {
        console.warn('Guardian role lookup failed:', guardianResult.error.message);
      } else if (guardianResult.data?.is_verified === true && !guardianResult.data?.revoked_at) {
        roles.push('guardian');
      }

      if (staffResult.error && staffResult.error.code !== 'PGRST116') {
        console.warn('Staff role lookup failed:', staffResult.error.message);
      } else if (staffResult.data?.is_active === true) {
        // Only platform administrators may enter the platform admin console.
        // Agency staff roles are retained for future agency-specific screens.
        if (staffResult.data.role === 'platform_admin') roles.push('admin');
        nextStaffRole = staffResult.data.role;
        nextAgencyId = staffResult.data.agency_id;
      }

      if (cancelled) return;
      setAvailableRoles(roles);
      setStaffRole(nextStaffRole);
      setAgencyId(nextAgencyId);
      setRole((currentRole) => roles.includes(currentRole) ? currentRole : DEFAULT_ROLE);
      setRoleLoading(false);
    };

    fetchRoles().catch((error) => {
      console.error('Failed to load authenticated roles:', error);
      if (!cancelled) {
        setRole(DEFAULT_ROLE);
        setAvailableRoles([DEFAULT_ROLE]);
        setStaffRole(null);
        setAgencyId(null);
        setRoleLoading(false);
      }
    });

    return () => { cancelled = true; };
  }, [user]);

  const switchRole = (newRole) => {
    if (availableRoles.includes(newRole)) setRole(newRole);
  };

  return (
    <RoleContext.Provider value={{
      role,
      setRole: switchRole,
      availableRoles,
      staffRole,
      agencyId,
      roleLoading,
    }}>
      {children}
    </RoleContext.Provider>
  );
};

export const useRole = () => {
  const context = useContext(RoleContext);
  if (!context) throw new Error('useRole must be used within a RoleProvider');
  return context;
};
