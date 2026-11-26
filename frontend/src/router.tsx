import { createBrowserRouter, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { LoginPage } from './pages/auth/LoginPage';
import { PrivateHomePage } from './pages/private/PrivateHomePage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <ProtectedRoute />,
    children: [{ path: '/', element: <PrivateHomePage /> }],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);
