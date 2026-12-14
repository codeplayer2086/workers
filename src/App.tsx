import { hasEmployeePermission, type EmployeePermission } from './lib/employee-permissions';
import { CompanyLocaleProvider } from './context/CompanyLocaleContext';
import { DashboardLayout } from './components/layout/DashboardShell';
import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import type { UserRole } from './lib/validation';

const ContractLifecyclePage = lazy(() => import('./pages/employee/ContractLifecyclePage').then(m => ({ default: m.ContractLifecyclePage })));
const WorkerOperationsPage = lazy(() => import('./pages/employee/WorkerOperationsPage').then(m => ({ default: m.WorkerOperationsPage })));
const WorkerWorkspacePage = lazy(() => import('./pages/employee/WorkerWorkspacePage').then(m => ({ default: m.WorkerWorkspacePage })));
const CompanyPlacementsPage = lazy(() => import('./pages/agent/CompanyPlacementsPage').then(m => ({ default: m.CompanyPlacementsPage })));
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
const WorkerNewPage = lazy(() =>
  import('./pages/employee/WorkerNewPage').then((m) => ({ default: m.WorkerNewPage }))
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
const CashFlowPage = lazy(() =>
  import('./pages/employee/CashFlowPage').then((m) => ({ default: m.CashFlowPage }))
);
const AgentListPage = lazy(() =>
  import('./pages/employee/AgentListPage').then((m) => ({ default: m.AgentListPage }))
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

function RequireStaffPermission({ permission, allowCompany = false, children }: {
  permission: EmployeePermission;
  allowCompany?: boolean;
  children: React.ReactElement;
}) {
  const { user } = useAuth();
  return (
    <RequireRole roles={allowCompany ? ['ADMIN', 'EMPLOYEE', 'COMPANY'] : ['ADMIN', 'EMPLOYEE']}>
      {user?.role === 'EMPLOYEE' && !hasEmployeePermission(user, permission)
        ? <Navigate to="/employee" replace /> : children}
    </RequireRole>
  );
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
    <AuthProvider><CompanyLocaleProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<HomeRedirect />} />

          <Route element={<DashboardLayout />}>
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
                <WorkerOperationsPage />
              </RequireRole>
            }
          />
          <Route
            path="/employee/workers/new"
            element={
              <RequireStaffPermission permission="workers.edit">
                <WorkerNewPage />
              </RequireStaffPermission>
            }
          />
          <Route
            path="/employee/workers/:id/edit"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE']}>
                <WorkerWorkspacePage />
              </RequireRole>
            }
          />

          <Route path="/employee/workers/:id" element={<RequireRole roles={['ADMIN','EMPLOYEE']}><WorkerWorkspacePage /></RequireRole>} />
          <Route path="/employee/contracts" element={<RequireStaffPermission permission="contracts.manage"><ContractLifecyclePage /></RequireStaffPermission>} />
          <Route path="/cash-flow" element={<RequireStaffPermission permission="cash_flow.access"><CashFlowPage /></RequireStaffPermission>} />
          <Route path="/agent-list/*" element={<RequireStaffPermission permission="local_agents.manage"><AgentListPage /></RequireStaffPermission>} />

          <Route path="/agent/placements" element={<RequireRole roles={['COMPANY']}><CompanyPlacementsPage /></RequireRole>} />
          {/* Agent Candidate Portal & CV Engine Routes */}
          <Route
            path="/agent"
            element={
              <RequireRole roles={['COMPANY']}>
                <AgentOverviewPage />
              </RequireRole>
            }
          />
          <Route
            path="/agent/candidates"
            element={
              <RequireRole roles={['COMPANY']}>
                <AgentCandidatesPage />
              </RequireRole>
            }
          />
          <Route
            path="/agent/candidates/:id"
            element={
              <RequireStaffPermission permission="cv.export_send" allowCompany>
                <AgentCandidateDetailPage />
              </RequireStaffPermission>
            }
          />
          <Route
            path="/agent/send-cv"
            element={
              <RequireStaffPermission permission="cv.export_send" allowCompany>
                <AgentSendCvPage />
              </RequireStaffPermission>
            }
          />
          <Route
            path="/agent/customers"
            element={
              <RequireStaffPermission permission="customers.manage" allowCompany>
                <AgentCustomersPage />
              </RequireStaffPermission>
            }
          />
          <Route
            path="/dashboard/agent/customers"
            element={
              <RequireStaffPermission permission="customers.manage" allowCompany>
                <AgentCustomersPage />
              </RequireStaffPermission>
            }
          />

          <Route
            path="/profile"
            element={
              <RequireRole roles={['ADMIN', 'EMPLOYEE', 'COMPANY']}>
                <ProfilePage />
              </RequireRole>
            }
          />

          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </CompanyLocaleProvider></AuthProvider>
  );
}
