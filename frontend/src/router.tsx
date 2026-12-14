/* This module intentionally exports route config alongside lazy page components. */
/* eslint react-refresh/only-export-components: off */
import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { LoginPage } from './pages/auth/LoginPage';
import { AppShell } from './layouts/AppShell';
import { LoadingSpinner } from './components/ui/ui';

const DashboardPage = lazy(() => import('./features/dashboard/DashboardPage').then((module) => ({ default: module.DashboardPage })));
const TasksPage = lazy(() => import('./pages/app/TasksPage').then((module) => ({ default: module.TasksPage })));
const TimetablePage = lazy(() => import('./pages/app/TimetablePage').then((module) => ({ default: module.TimetablePage })));
const WaterPage = lazy(() => import('./pages/app/WaterPage').then((module) => ({ default: module.WaterPage })));
const SleepPage = lazy(() => import('./pages/app/SleepPage').then((module) => ({ default: module.SleepPage })));
const TrainingPage = lazy(() => import('./features/training/TrainingPage').then((module) => ({ default: module.TrainingPage })));
const KnowledgePage = lazy(() => import('./features/knowledge/KnowledgePage').then((module) => ({ default: module.KnowledgePage })));
const SettingsPage = lazy(() => import('./pages/app/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const NotFoundPage = lazy(() => import('./pages/app/NotFoundPage').then((module) => ({ default: module.NotFoundPage })));
const loading = <LoadingSpinner label="Opening your workspace…" />;

export function createAppRoutes(): RouteObject[] {
  return [
    { path: '/login', element: <LoginPage /> },
    {
      element: <ProtectedRoute />,
      children: [{
        element: <AppShell />,
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },
          { path: 'dashboard', element: <Suspense fallback={loading}><DashboardPage /></Suspense> },
          { path: 'tasks', element: <Suspense fallback={loading}><TasksPage /></Suspense> },
          { path: 'timetable', element: <Suspense fallback={loading}><TimetablePage /></Suspense> },
          { path: 'water', element: <Suspense fallback={loading}><WaterPage /></Suspense> },
          { path: 'sleep', element: <Suspense fallback={loading}><SleepPage /></Suspense> },
          { path: 'training', element: <Suspense fallback={loading}><TrainingPage /></Suspense> },
          { path: 'knowledge', element: <Suspense fallback={loading}><KnowledgePage /></Suspense> },
          { path: 'settings', element: <Suspense fallback={loading}><SettingsPage /></Suspense> },
        ],
      }],
    },
    { path: '*', element: <Suspense fallback={loading}><NotFoundPage /></Suspense> },
  ];
}

export const router = createBrowserRouter(createAppRoutes());
