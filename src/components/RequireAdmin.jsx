import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';

export default function RequireAdmin() {
  const { user } = useAuth();
  if (!user || user.role !== 'admin') return <Navigate to="/portal" replace />;
  return <Outlet />;
}