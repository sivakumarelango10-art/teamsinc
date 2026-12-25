import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { getRolePath } from '../../utils/roles';
import { StatusPage } from '../../pages/common/StatusPage';
import { AppLoader } from './loading';

const ProtectedRoute = ({ children, allowedRoles }) => {
  const { profile, loading } = useAuth();
  const location = useLocation();

  if (loading) return <AppLoader />;
  if (!profile) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    return <StatusPage kind="forbidden" homePath={getRolePath(profile.role)} />;
  }

  return children;
};

export default ProtectedRoute;
