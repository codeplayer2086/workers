import { ContractLifecyclePage } from './pages/employee/ContractLifecyclePage';
import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import type { UserRole } from './lib/validation';

const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const AdminOverviewPage = lazy(() =>
  import('./pages/admin/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage }))
);
const AdminCompaniesPage = lazy(() =>
  import('./pages/admin/AdminCompaniesPage').then((m) => ({ default: m.AdminCompaniesPage }))
);
const AdminAgentsPage = lazy(() =>
  import('./pages/admin/AdminAgentsPage').then((m) => ({ default: m.AdminAgentsPage }))
);
const AdminEmployeesPage = lazy(() =>
  import('./pages/admin/AdminEmployeesPage').then((m) => ({ default: m.AdminEmployeesPage }))
);
const AdminAdminsPage = lazy(() =>
  import('./pages/admin/AdminAdminsPage').then((m) => ({ default: m.AdminAdminsPage }))
);
const AdminLogsPage = lazy(() =>
  import('./pages/admin/AdminLogsPage').then((m) => ({ default: m.AdminLogsPage }))
);
const EmployeeOverviewPage = lazy(() =>
  import('./pages/employee/EmployeeOverviewPage').then((m) => ({ default: m.EmployeeOverviewPage }))
);
const WorkersDirectoryPage = lazy(() =>
  import('./pages/employee/WorkersDirectoryPage').then((m) => ({ default: m.WorkersDirectoryPage }))
);
const WorkerNewPage = lazy(() =>
  import('./pages/employee/WorkerNewPage').then((m) => ({ default: m.WorkerNewPage }))
);
const WorkerEditPage = lazy(() =>
  import('./pages/employee/WorkerEditPage').then((m) => ({ default: m.WorkerEditPage }))
);
const AgentOverviewPage = lazy(() =>
  import('./pages/agent/AgentOverviewPage').then((m) => ({ default: m.AgentOverviewPage }))
);
const AgentCandidatesPage = lazy(() =>
  import('./pages/agent/AgentCandidatesPage').then((m) => ({ default: m.AgentCandidatesPage }))
);
const AgentCandidateDetailPage = lazy(() =>
  import('./pages/agent/AgentCandidateDetailPage').then((m) => ({
    default: m.AgentCandidateDetailPage,
  }))
);
const AgentCustomersPage = lazy(() =>
  import('./pages/agent/AgentCustomersPage').then((m) => ({ default: m.AgentCustomersPage }))
);
const AgentSendCvPage = lazy(() =>
  import('./pages/agent/AgentSendCvPage').then((m) => ({ default: m.AgentSendCvPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
      Loading view...
    </div>
  );
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading portal...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'ADMIN') return <Navigate to="/admin" replace />;
  if (user.role === 'EMPLOYEE') return <Navigate to="/employee" replace />;
  return <Navigate to="/agent" replace />;
}

function RequireRole({
  roles,
  children,
}: {
  roles: UserRole[];
  children: React.ReactElement;
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verifying session...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

function RequireSuperAdmin({ children }: { children: React.ReactElement }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verifying session...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'ADMIN') return <Navigate to="/" replace />;
  if (!user.isSuperAdmin) return <Navigate to="/admin" replace />;
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<HomeRedirect />} />

          {/* Admin Routes */}
          <Route
            path="/admin"
            element={
              <RequireRole roles={['ADMIN']}>
                <AdminOverviewPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/companies"
            element={
              <RequireRole roles={['ADMIN']}>
                <AdminCompaniesPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/agents"
            element={
              <RequireRole roles={['ADMIN']}>
                <AdminAgentsPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/employees"
            element={
              <RequireRole roles={['ADMIN']}>
                <AdminEmployeesPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/admins"
            element={
              <RequireSuperAdmin>
                <AdminAdminsPage />
              </RequireSuperAdmin>
            }
          />
          <Route
            path="/admin/logs"
            element={
              <RequireRole roles={['ADMIN']}>
                <AdminLogsPage />
              </RequireRole>
            }
          />

          {/* Shared Employee & Admin Worker Directory Routes */}
          <Route
            path="/employee"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE']}>
                <EmployeeOverviewPage />
              </RequireRole>
            }
          />
          <Route
            path="/employee/workers"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE']}>
                <WorkersDirectoryPage />
              </RequireRole>
            }
          />
          <Route
            path="/employee/workers/new"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE']}>
                <WorkerNewPage />
              </RequireRole>
            }
          />
          <Route
            path="/employee/workers/:id/edit"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE']}>
                <WorkerEditPage />
              </RequireRole>
            }
          />

          <Route path="/employee/contracts" element={<RequireRole roles={['ADMIN', 'EMPLOYEE']}><ContractLifecyclePage /></RequireRole>} />

          {/* Agent Candidate Portal & CV Engine Routes */}
          <Route
            path="/agent"
            element={
              <RequireRole roles={['COMPANY_REPRESENTATIVE']}>
                <AgentOverviewPage />
              </RequireRole>
            }
          />
          <Route
            path="/agent/candidates"
            element={
              <RequireRole roles={['COMPANY_REPRESENTATIVE']}>
                <AgentCandidatesPage />
              </RequireRole>
            }
          />
          <Route
            path="/agent/candidates/:id"
            element={
              <RequireRole roles={['COMPANY_REPRESENTATIVE', 'ADMIN', 'EMPLOYEE']}>
                <AgentCandidateDetailPage />
              </RequireRole>
            }
          />
          <Route
            path="/agent/send-cv"
            element={
              <RequireRole roles={['COMPANY_REPRESENTATIVE']}>
                <AgentSendCvPage />
              </RequireRole>
            }
          />
          <Route
            path="/agent/customers"
            element={
              <RequireRole roles={['COMPANY_REPRESENTATIVE']}>
                <AgentCustomersPage />
              </RequireRole>
            }
          />
          <Route
            path="/dashboard/agent/customers"
            element={
              <RequireRole roles={['COMPANY_REPRESENTATIVE']}>
                <AgentCustomersPage />
              </RequireRole>
            }
          />

          <Route
            path="/profile"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE', 'COMPANY_REPRESENTATIVE']}>
                <ProfilePage />
              </RequireRole>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
