import React, { createContext, useContext, useState, useEffect } from 'react';
import { supabase } from '../services/supabase';
import { encryptedStorage } from '../utils/encryptedStorage';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);

  useEffect(() => {
    let mounted = true;

    // Subscribe before restoring or creating a session so auth events are not missed.
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) setUser(session?.user || null);
    });

    const initializeAuth = async () => {
      // Local-data migration must not prevent access to emergency functionality.
      try {
        await encryptedStorage.migrate();
      } catch (error) {
        console.warn('Local data migration failed:', error);
      }

      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;

        // Citizens skip visible login. Supabase still creates an authenticated
        // identity so ownership policies can rely on auth.uid().
        if (!sessionData.session) {
          const { data, error } = await supabase.auth.signInAnonymously();
          if (error) throw error;
          if (mounted) setUser(data.user || null);
        } else if (mounted) {
          setUser(sessionData.session.user || null);
        }
      } catch (error) {
        console.error('Failed to initialize Zenca session:', error);
        if (mounted) setAuthError(error);
      } finally {
        if (mounted) setLoading(false);
      }
    };

    initializeAuth();

    return () => {
      mounted = false;
      subscription?.subscription?.unsubscribe();
    };
  }, []);

  const login = async (email, password) => {
    setAuthError(null);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(error);
      throw error;
    }
    setUser(data.user);
    return data;
  };

  const signup = async (email, password) => {
    setAuthError(null);
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) {
      setAuthError(error);
      throw error;
    }
    setUser(data.user);
    return data;
  };

  const logout = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, authError, login, signup, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
