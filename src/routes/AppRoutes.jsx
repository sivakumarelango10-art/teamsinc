import React, { Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { getRolePath } from '../utils/roles';
import ChunkErrorBoundary from '../components/common/ChunkErrorBoundary';

// Layout
import DashboardLayout from '../components/layout/DashboardLayout';
import ProtectedRoute from '../components/common/ProtectedRoute';
import LoadingSpinner from '../components/common/LoadingSpinner';
import Legal from '../pages/legal/LegalPages'; // not loaded later: its HTML is already on the screen when the app starts

// Lightweight fallback for fast page transitions
const PageLoadingFallback = () => (
  <div className="flex-1 flex items-center justify-center min-h-[360px]">
    <LoadingSpinner text="Loading view..." size="medium" />
  </div>
);

// Route-level code-splitting with automated stale-chunk loading recovery
const Login = lazyWithRetry(() => import('../pages/auth/Login'), 'Login');
const FounderDashboard = lazyWithRetry(() => import('../pages/founder/FounderDashboard'), 'FounderDashboard');
const Users = lazyWithRetry(() => import('../pages/founder/Users'), 'Users');
const Departments = lazyWithRetry(() => import('../pages/founder/Departments'), 'Departments');
const Reports = lazyWithRetry(() => import('../pages/founder/Reports'), 'Reports');

const AdminDashboard = lazyWithRetry(() => import('../pages/admin/AdminDashboard'), 'AdminDashboard');
const Automation = lazyWithRetry(() => import('../pages/automation/Automation'), 'Automation');
const Integrations = lazyWithRetry(() => import('../pages/integrations/Integrations'), 'Integrations');
const SignInReturn = lazyWithRetry(() => import('../pages/integrations/SignInReturn'), 'SignInReturn');
const TaskPage = lazyWithRetry(() => import('../pages/tasks/TaskPage'), 'TaskPage');
const Tasks = lazyWithRetry(() => import('../pages/admin/Tasks'), 'Tasks');
const DailyPlanning = lazyWithRetry(() => import('../pages/admin/DailyPlanning'), 'DailyPlanning');

const MemberDashboard = lazyWithRetry(() => import('../pages/member/MemberDashboard'), 'MemberDashboard');
const MyTasks = lazyWithRetry(() => import('../pages/member/MyTasks'), 'MyTasks');
const MyDailyPlan = lazyWithRetry(() => import('../pages/member/MyDailyPlan'), 'MyDailyPlan');
const TeamChat = lazyWithRetry(() => import('../pages/chat/TeamChat'), 'TeamChat');
const AdvisorDashboard = lazyWithRetry(() => import('../pages/advisor/AdvisorDashboard'), 'AdvisorDashboard');
const AdvisorTasks = lazyWithRetry(() => import('../pages/advisor/AdvisorTasks'), 'AdvisorTasks');

const BugManagement = lazyWithRetry(() => import('../pages/bugs/BugManagement'), 'BugManagement');
const MyReportedBugs = lazyWithRetry(() => import('../pages/bugs/MyReportedBugs'), 'MyReportedBugs');
const MeetingHub = lazyWithRetry(() => import('../pages/meetings/MeetingHub'), 'MeetingHub');
const Profile = lazyWithRetry(() => import('../pages/profile/Profile'), 'Profile');
const Settings = lazyWithRetry(() => import('../pages/settings/Settings'), 'Settings');
const PublicPage = lazyWithRetry(() => import('../pages/public/PublicPage'), 'PublicPage');
const NotFound = lazyWithRetry(() => import('../pages/common/NotFound'), 'NotFound');
const Requests = lazyWithRetry(() => import('../pages/requests/Requests'), 'Requests');
const Leave = lazyWithRetry(() => import('../pages/leave/Leave'), 'Leave');
const Lifecycle = lazyWithRetry(() => import('../pages/lifecycle/Lifecycle'), 'Lifecycle');
const Time = lazyWithRetry(() => import('../pages/time/Time'), 'Time');
const Expenses = lazyWithRetry(() => import('../pages/expenses/Expenses'), 'Expenses');
const Insights = lazyWithRetry(() => import('../pages/insights/Insights'), 'Insights');
const Skills = lazyWithRetry(() => import('../pages/skills/Skills'), 'Skills');
const Clients = lazyWithRetry(() => import('../pages/clients/Clients'), 'Clients');
const Portal = lazyWithRetry(() => import('../pages/portal/Portal'), 'Portal');
const Capacity = lazyWithRetry(() => import('../pages/capacity/Capacity'), 'Capacity');
const Knowledge = lazyWithRetry(() => import('../pages/knowledge/Knowledge'), 'Knowledge');
const Goals = lazyWithRetry(() => import('../pages/goals/Goals'), 'Goals');
const MeetingRoom = lazyWithRetry(() => import('../pages/meetings/MeetingRoom'), 'MeetingRoom');
const Incidents = lazyWithRetry(() => import('../pages/incidents/Incidents'), 'Incidents');
const Recognition = lazyWithRetry(() => import('../pages/recognition/Recognition'), 'Recognition');
const ProjectHub = lazyWithRetry(() => import('../pages/projects/ProjectHub'), 'ProjectHub');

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
  ['/incidents', 'Incidents', Incidents],
  ['/recognition', 'Recognition and surveys', Recognition],
  ['/automation', 'Automations', Automation],
  ['/integrations', 'Integrations & MCP', Integrations],
  ['/integrations/callback', 'Integrations & MCP', SignInReturn],
  ['/tasks/:id', 'Task', TaskPage]
];

const OPEN_TO_ALL = ['/terms', '/privacy', '/cookies'];

export const AppRoutes = () => {
  const { profile, isClient, loading, error } = useAuth();
  const { pathname } = useLocation();

  if (loading && !OPEN_TO_ALL.includes(pathname)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <LoadingSpinner text="Starting TeamSinc..." size="large" />
      </div>
    );
  }

  // A client gets the portal and the open pages. None of the pages of the workspace exists for them.
  if (isClient) {
    return (
      <Suspense fallback={<PageLoadingFallback />}>
        <Routes>
          {OPEN_TO_ALL.map((path) => <Route key={path} path={path} element={<Legal page={path.slice(1)} />} />)}
          {['/features', '/help', '/about'].map((path) => <Route key={path} path={path} element={<PublicPage path={path} />} />)}
          <Route path="/portal" element={<Portal />} />
          <Route path="*" element={<Navigate to="/portal" replace />} />
        </Routes>
      </Suspense>
    );
  }

  const goTo = (page) => <Navigate to={profile ? getRolePath(profile.role, page) : '/login'} replace />;

  return (
    <Suspense fallback={<PageLoadingFallback />}>
      <Routes>
      {/* Root Route Redirect */}
      <Route path="/" element={profile || error ? goTo('dashboard') : <PublicPage path="/" />} />

      {/* Top-Level User Directory Redirect for all roles */}
      <Route path="/users" element={goTo('users')} />

      {/* Public Route */}
      <Route
        path="/login"
        element={profile ? goTo('dashboard') : <Login />}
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
                <TeamChat />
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
    </Suspense>
  );
};

export default AppRoutes;
