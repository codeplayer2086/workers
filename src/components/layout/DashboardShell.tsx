import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Building2, ClipboardList, Globe2, House, LogOut, Menu, MessageCircle, Plane,
  Search, Send, ShieldCheck, UserCheck, UserCircle, UserPlus, Users, X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

const workerDirectory = '/employee/workers';
const agentDirectory = '/agent/candidates';
const profile = { label: 'My Account', to: '/profile', icon: UserCircle };
const navigation = {
  ADMIN: [
    { label: 'Dashboard', to: '/admin', icon: House },
    { label: 'Contract Lifecycle', to: '/employee/contracts', icon: ClipboardList },
    { label: 'Workers', to: workerDirectory, icon: Users, nested: true },
    { label: 'Employees', to: '/admin/employees', icon: UserCheck },
    { label: 'Companies & CV', to: '/admin/companies', icon: Building2 },
    { label: 'Company Representatives', to: '/admin/agents', icon: Globe2 },
    { label: 'Activity Logs', to: '/admin/logs', icon: ClipboardList },
    profile,
  ],
  EMPLOYEE: [
    { label: 'Dashboard', to: '/employee', icon: House },
    { label: 'Register Worker', to: '/employee/workers/new', icon: UserPlus },
    { label: 'Contract Lifecycle', to: '/employee/contracts', icon: ClipboardList },
    { label: 'All Workers', to: workerDirectory, icon: Users, nested: true },
    profile,
  ],
  COMPANY_REPRESENTATIVE: [
    { label: 'Dashboard', to: '/agent', icon: House },
    { label: 'Browse Workers', to: agentDirectory, icon: Users, nested: true },
    { label: 'Send CV', to: '/agent/send-cv', icon: Send },
    { label: 'My Customers', to: '/agent/customers', icon: MessageCircle },
    profile,
  ],
};

export function DashboardShell({
  title, breadcrumb, description, primaryAction, children,
}: {
  title: string;
  breadcrumb: string;
  description?: string;
  primaryAction?: ReactNode;
  children: ReactNode;
}) {
  const { user, company, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const urlQuery = new URLSearchParams(location.search).get('search') ?? '';
  const [search, setSearch] = useState(urlQuery);

  useEffect(() => {
    setSearch(urlQuery);
    setMenuOpen(false);
  }, [location.key, urlQuery]);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const update = () => {
      setDesktop(media.matches);
      if (media.matches) setMenuOpen(false);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      if (restoreFocus.current) {
        restoreFocus.current = false;
        toggleRef.current?.focus();
      }
      return;
    }
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        restoreFocus.current = true;
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  if (!user) return null;

  const items =
    user.role === 'ADMIN'
      ? user.isSuperAdmin
        ? [
            ...navigation.ADMIN.slice(0, 2),
            { label: 'Admins', to: '/admin/admins', icon: ShieldCheck },
            ...navigation.ADMIN.slice(2),
          ]
        : navigation.ADMIN
      : navigation[user.role];
  const homePath = items[0].to;
  const isHome = location.pathname === homePath;
  const directory = user.role === 'COMPANY_REPRESENTATIVE' ? agentDirectory : workerDirectory;
  const roleLabel =
    user.role === 'ADMIN'
      ? user.isSuperAdmin
        ? 'Super Administrator'
        : 'Administrator'
      : { EMPLOYEE: 'Employee', COMPANY_REPRESENTATIVE: 'Company Representative' }[user.role];
  const accountName = user.role === 'COMPANY_REPRESENTATIVE' ? company?.nameEn || user.fullName : user.fullName;
  const initials = accountName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

  const sidebar = (mobile: boolean) => (
    <div className="portal-sidebar">
      <div className="portal-brand">
        <Link to={homePath} onClick={() => setMenuOpen(false)}>
          <span className="portal-brand-mark"><Globe2 aria-hidden="true" /></span>
          <span>Digital Worker Profile &amp; International Recruitment Management System</span>
        </Link>
        {mobile && <button ref={closeRef} type="button" aria-label="Close navigation" onClick={() => {
          setMenuOpen(false);
          toggleRef.current?.focus();
        }}><X size={20} /></button>}
      </div>
      {user.role !== 'ADMIN' && (
        <Link to="/profile" className="portal-sidebar-account" onClick={() => setMenuOpen(false)}>
          <span className="portal-avatar" aria-hidden="true">{initials}</span>
          <span className="min-w-0"><strong className="block truncate">{accountName}</strong><small>{roleLabel}</small></span>
        </Link>
      )}
      <nav aria-label="Primary navigation" className="portal-nav">
        {items.map(({ label, to, icon: Icon, ...item }) => {
          const nested = 'nested' in item && location.pathname !== '/employee/workers/new';
          return (
            <NavLink key={to} to={to} end={!nested} onClick={() => setMenuOpen(false)}>
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          );
        })}
        <button type="button" onClick={async () => {
          await logout();
          navigate('/login');
        }}>
          <LogOut size={20} aria-hidden="true" /> <span>Sign Out</span>
        </button>
      </nav>
      <div className="portal-sidebar-bottom">
        <div className="portal-sidebar-banner">
          <Plane aria-hidden="true" />
          <strong>Connecting talent<br />across the world</strong>
        </div>
        <div className="portal-sidebar-footer"><ShieldCheck size={17} aria-hidden="true" /> Maktab Placement</div>
      </div>
    </div>
  );

  return (
    <div className="portal-shell">
      <aside className={collapsed ? 'hidden' : 'hidden w-64 shrink-0 lg:block 2xl:w-[17rem]'}>
        <div className="sticky top-0 h-dvh">{sidebar(false)}</div>
      </aside>
      {menuOpen && (
        <div className="fixed inset-0 z-50 flex bg-[#081632]/65 lg:hidden" onClick={(event) => {
          if (event.target === event.currentTarget) {
            restoreFocus.current = true;
            setMenuOpen(false);
          }
        }}>
          <aside role="dialog" aria-modal="true" aria-label="Navigation menu" className="h-dvh w-72 max-w-[88vw]">{sidebar(true)}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col" inert={menuOpen || undefined}>
        <header className="portal-topbar">
          <button ref={toggleRef} type="button" className="portal-menu-button" aria-label="Toggle navigation"
            aria-expanded={desktop ? !collapsed : menuOpen}
            onClick={() => {
              if (desktop) setCollapsed((value) => !value);
              else setMenuOpen(true);
            }}>
            <Menu size={23} aria-hidden="true" />
          </button>
          <form className="portal-top-search" onSubmit={(event) => {
            event.preventDefault();
            const query = search.trim();
            navigate(query ? directory + '?' + new URLSearchParams({ search: query }) : directory);
          }}>
            <button type="submit" aria-label="Search workers"><Search size={19} aria-hidden="true" /></button>
            <input aria-label="Search workers by name or code" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search workers by name or code…" />
          </form>
          <Link to="/profile" className="portal-top-account" aria-label="My account">
            <span className="portal-avatar" aria-hidden="true">{initials}</span>
            <span className="hidden min-w-0 sm:block"><strong className="block max-w-44 truncate">{accountName}</strong><small>{roleLabel}</small></span>
          </Link>
        </header>

        <main className="portal-main">
          <div className="portal-page-title">
            {isHome && <span className="portal-title-icon"><House size={26} aria-hidden="true" /></span>}
            <div className="min-w-0 flex-1">
              {!isHome && <p className="portal-breadcrumb">{breadcrumb}</p>}
              <h1>{title}</h1>
              {description && <p className="portal-description">{description}</p>}
            </div>
            {primaryAction}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
