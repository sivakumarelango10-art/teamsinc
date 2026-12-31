import React, { Suspense, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { getRolePath } from '../utils/roles';
import { forgetWantedPath, readWantedPath } from '../utils/wantedPath';
import ChunkErrorBoundary from '../components/common/ChunkErrorBoundary';

// Layout
import DashboardLayout from '../components/layout/DashboardLayout';
import ProtectedRoute from '../components/common/ProtectedRoute';
import { AppLoader, RouteLoader } from '../components/common/loading';
import { StatusPage } from '../pages/common/StatusPage';
import { lazyPage } from './lazyPage';
import Legal from '../pages/legal/LegalPages'; // not loaded later: its HTML is already on the screen when the app starts

// Route-level code-splitting with automated stale-chunk loading recovery
const Login = lazyPage(() => import('../pages/auth/Login'), 'Login');
const FounderDashboard = lazyPage(() => import('../pages/founder/FounderDashboard'), 'FounderDashboard');
const Users = lazyPage(() => import('../pages/founder/Users'), 'Users');
const Departments = lazyPage(() => import('../pages/founder/Departments'), 'Departments');
const Reports = lazyPage(() => import('../pages/founder/Reports'), 'Reports');

const AdminDashboard = lazyPage(() => import('../pages/admin/AdminDashboard'), 'AdminDashboard');
const Automation = lazyPage(() => import('../pages/automation/Automation'), 'Automation');
const Integrations = lazyPage(() => import('../pages/integrations/Integrations'), 'Integrations');
const SignInReturn = lazyPage(() => import('../pages/integrations/SignInReturn'), 'SignInReturn');
const TaskPage = lazyPage(() => import('../pages/tasks/TaskPage'), 'TaskPage');
const Tasks = lazyPage(() => import('../pages/admin/Tasks'), 'Tasks');
const DailyPlanning = lazyPage(() => import('../pages/admin/DailyPlanning'), 'DailyPlanning');

const MemberDashboard = lazyPage(() => import('../pages/member/MemberDashboard'), 'MemberDashboard');
const MyTasks = lazyPage(() => import('../pages/member/MyTasks'), 'MyTasks');
const MyDailyPlan = lazyPage(() => import('../pages/member/MyDailyPlan'), 'MyDailyPlan');
const TeamChat = lazyWithRetry(() => import('../pages/chat/TeamChat'), 'TeamChat');
const AdvisorDashboard = lazyPage(() => import('../pages/advisor/AdvisorDashboard'), 'AdvisorDashboard');
const AdvisorTasks = lazyPage(() => import('../pages/advisor/AdvisorTasks'), 'AdvisorTasks');

const BugManagement = lazyPage(() => import('../pages/bugs/BugManagement'), 'BugManagement');
const MyReportedBugs = lazyPage(() => import('../pages/bugs/MyReportedBugs'), 'MyReportedBugs');
const MeetingHub = lazyPage(() => import('../pages/meetings/MeetingHub'), 'MeetingHub');
const Profile = lazyPage(() => import('../pages/profile/Profile'), 'Profile');
const Settings = lazyPage(() => import('../pages/settings/Settings'), 'Settings');
const PublicPage = lazyPage(() => import('../pages/public/PublicPage'), 'PublicPage');
const NotFound = lazyPage(() => import('../pages/common/NotFound'), 'NotFound');
const Requests = lazyPage(() => import('../pages/requests/Requests'), 'Requests');
const Leave = lazyPage(() => import('../pages/leave/Leave'), 'Leave');
const Lifecycle = lazyPage(() => import('../pages/lifecycle/Lifecycle'), 'Lifecycle');
const Time = lazyPage(() => import('../pages/time/Time'), 'Time');
const Expenses = lazyPage(() => import('../pages/expenses/Expenses'), 'Expenses');
const Insights = lazyPage(() => import('../pages/insights/Insights'), 'Insights');
const Skills = lazyPage(() => import('../pages/skills/Skills'), 'Skills');
const Clients = lazyPage(() => import('../pages/clients/Clients'), 'Clients');
const Portal = lazyPage(() => import('../pages/portal/Portal'), 'Portal');
const Capacity = lazyPage(() => import('../pages/capacity/Capacity'), 'Capacity');
const Knowledge = lazyPage(() => import('../pages/knowledge/Knowledge'), 'Knowledge');
const Goals = lazyPage(() => import('../pages/goals/Goals'), 'Goals');
const MeetingRoom = lazyPage(() => import('../pages/meetings/MeetingRoom'), 'MeetingRoom');
const ContentReports = lazyPage(() => import('../pages/reports/ContentReports'), 'ContentReports');
const Incidents = lazyPage(() => import('../pages/incidents/Incidents'), 'Incidents');
const Recognition = lazyPage(() => import('../pages/recognition/Recognition'), 'Recognition');
const ProjectHub = lazyPage(() => import('../pages/projects/ProjectHub'), 'ProjectHub');

/** Pages with one address for every role. What a person sees there is decided by the server. */
const SHARED_PAGES = [
  ['/requests', 'Requests', Requests],
  ['/leave', 'Leave and availability', Leave],
  ['/time', 'Time', Time],
  ['/lifecycle', 'Joining and leaving', Lifecycle],
  ['/capacity', 'Capacity', Capacity],
  ['/clients', 'Clients', Clients],
  ['/expenses', 'Expenses', Expenses],
  ['/insights', 'Leadership overview', Insights],
  ['/skills', 'Skills and learning', Skills],
  ['/knowledge', 'Knowledge base', Knowledge],
  ['/goals', 'Goals', Goals],
  ['/meetings/:id', 'Meeting', MeetingRoom],
  ['/content-reports', 'Reported content', ContentReports],
  ['/incidents', 'Incidents', Incidents],
  ['/recognition', 'Recognition and surveys', Recognition],
  ['/automation', 'Automations', Automation],
  ['/integrations', 'Integrations & MCP', Integrations],
  ['/integrations/callback', 'Integrations & MCP', SignInReturn],
  ['/tasks/:id', 'Task', TaskPage]
];

const OPEN_TO_ALL = ['/terms', '/privacy', '/cookies'];

/** Signed in: on to the page that was wanted before, once. */
const AfterSignIn = ({ role }) => {
  const [path] = useState(() => readWantedPath(role));
  useEffect(forgetWantedPath, []);
  return <Navigate to={path} replace />;
};

export const AppRoutes = () => {
  const { profile, isClient, loading, error, isUnreachable, retry } = useAuth();
  const { pathname } = useLocation();

  const isOpenPage = OPEN_TO_ALL.includes(pathname);
  if (loading && !isOpenPage) return <AppLoader />;
  // Signed in, but the profile could not be loaded: signing in again would not help.
  if (isUnreachable && !isOpenPage) return <StatusPage kind="unavailable" onRetry={retry} />;

  // A client gets the portal and the open pages. None of the pages of the workspace exists for them.
  if (isClient) {
    return (
      <Routes>
          {OPEN_TO_ALL.map((path) => <Route key={path} path={path} element={<Legal page={path.slice(1)} />} />)}
          {['/features', '/help', '/about'].map((path) => <Route key={path} path={path} element={<PublicPage path={path} />} />)}
          <Route path="/portal" element={<Portal />} />
          <Route path="*" element={<Navigate to="/portal" replace />} />
      </Routes>
    );
  }

  const goTo = (page) => <Navigate to={profile ? getRolePath(profile.role, page) : '/login'} replace />;

  return (
    <Routes>
      {/* Root Route Redirect */}
      <Route path="/" element={profile ? <AfterSignIn role={profile.role} /> : error ? goTo('dashboard') : <PublicPage path="/" />} />

      {/* Top-Level User Directory Redirect for all roles */}
      <Route path="/users" element={goTo('users')} />

      {/* Public Route */}
      <Route
        path="/login"
        element={profile ? <AfterSignIn role={profile.role} /> : <Login />}
      />

      {/* Clients are handled above, so whoever comes here has to sign in or is a member */}
      <Route path="/portal" element={goTo('dashboard')} />

      {/* Open to everybody, signed in or not */}
      {['/features', '/help', '/about'].map((path) => <Route key={path} path={path} element={<PublicPage path={path} />} />)}
      <Route path="/terms" element={<Legal page="terms" />} />
      <Route path="/privacy" element={<Legal page="privacy" />} />
      <Route path="/cookies" element={<Legal page="cookies" />} />

      {/* Founder Protected Routes */}
      <Route
        path="/founder"
        element={
          <ProtectedRoute allowedRoles={['FOUNDER']}>
            <DashboardLayout title="Founder Portal" />
          </ProtectedRoute>
        }
      >
        <Route path="dashboard" element={<FounderDashboard />} />
        <Route path="bugs" element={<BugManagement />} />
        <Route path="users" element={<Users />} />
        <Route path="departments" element={<Departments />} />
        <Route path="reports" element={<Reports />} />
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Admin / Task Manager Protected Routes (Accessible by Admin and Founder) */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={['ADMIN', 'FOUNDER']}>
            <DashboardLayout title="Management Operations" />
          </ProtectedRoute>
        }
      >
        <Route path="dashboard" element={<AdminDashboard />} />
        <Route path="bugs" element={<BugManagement />} />
        <Route path="users" element={<Users />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="tasks/new" element={<Tasks startsWithForm />} />
        <Route path="daily-planning" element={<DailyPlanning />} />
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Founding Advisor Protected Routes (Oversight Portal) */}
      <Route
        path="/founding-advisor"
        element={
          <ProtectedRoute allowedRoles={['FOUNDING_ADVISOR']}>
            <DashboardLayout title="Founding Advisor Portal" />
          </ProtectedRoute>
        }
      >
        <Route path="dashboard" element={<AdvisorDashboard />} />
        <Route path="users" element={<Users />} />
        <Route path="tasks" element={<AdvisorTasks />} />
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Member Protected Routes */}
      <Route
        path="/member"
        element={
          <ProtectedRoute allowedRoles={['MEMBER']}>
            <DashboardLayout title="Team Workspace" />
          </ProtectedRoute>
        }
      >
        <Route path="dashboard" element={<MemberDashboard />} />
        <Route path="users" element={<Users />} />
        <Route path="tasks" element={<MyTasks />} />
        <Route path="daily-plan" element={<MyDailyPlan />} />
        <Route path="bugs" element={<MyReportedBugs />} />
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Project Management Hub (all authenticated roles; leadership manages projects) */}
      <Route
        path="/projects"
        element={
          <ProtectedRoute>
            <DashboardLayout title="Project Management Hub">
              <ProjectHub />
            </DashboardLayout>
          </ProtectedRoute>
        }
      />

      {/* Unified WhatsApp-Style Chats Route (All Authenticated Roles) */}
      <Route
        path="/chat"
        element={
          <ProtectedRoute>
            <DashboardLayout title="Chats">
              <ChunkErrorBoundary routeName="Chats">
                <Suspense fallback={<RouteLoader />}><TeamChat /></Suspense>
              </ChunkErrorBoundary>
            </DashboardLayout>
          </ProtectedRoute>
        }
      />

      {/* Meeting Hub (All Authenticated Roles) */}
      <Route
        path="/meetings"
        element={
          <ProtectedRoute>
            <DashboardLayout title="Meeting Hub">
              <MeetingHub />
            </DashboardLayout>
          </ProtectedRoute>
        }
      />
      <Route path="/founder/meetings" element={<Navigate to="/meetings" replace />} />
      <Route path="/admin/meetings" element={<Navigate to="/meetings" replace />} />
      <Route path="/member/meetings" element={<Navigate to="/meetings" replace />} />
      <Route path="/founding-advisor/meetings" element={<Navigate to="/meetings" replace />} />

      {/* Profiles: your own without an id, a colleague's with one */}
      {['/profile', '/profile/:profileId'].map((path) => (
        <Route
          key={path}
          path={path}
          element={
            <ProtectedRoute>
              <DashboardLayout title="Profile">
                <Profile />
              </DashboardLayout>
            </ProtectedRoute>
          }
        />
      ))}

      {SHARED_PAGES.map(([path, title, Page]) => (
        <Route key={path} path={path} element={<ProtectedRoute><DashboardLayout title={title}><Page /></DashboardLayout></ProtectedRoute>} />
      ))}

      {/* Personal settings (all roles) */}
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <DashboardLayout title="Settings">
              <Settings />
            </DashboardLayout>
          </ProtectedRoute>
        }
      />

      {/* Legacy Redirect for /leadership-chat to unified /chat */}
      <Route path="/leadership-chat" element={<Navigate to="/chat" replace />} />

      {/* Dedicated 404 Route */}
      <Route path="/404" element={<NotFound />} />

      {/* Fallback Catch-all Route for any unmatched URL */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default AppRoutes;
