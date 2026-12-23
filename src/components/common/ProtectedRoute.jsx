import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { getRolePath } from '../../utils/roles';
import { StatusPage } from '../../pages/common/StatusPage';
import LoadingSpinner from './LoadingSpinner';

const ProtectedRoute = ({ children, allowedRoles }) => {
  const { profile, loading, isUnreachable } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <LoadingSpinner text="Authenticating session..." size="large" />
      </div>
    );
  }

  // Signed in, but the profile could not be loaded: signing in again would not help.
  if (!profile && isUnreachable) return <StatusPage kind="unavailable" />;
  if (!profile) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    return <StatusPage kind="forbidden" homePath={getRolePath(profile.role)} />;
  }

  return children;
};

export default ProtectedRoute;
