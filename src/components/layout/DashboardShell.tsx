import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { createContext, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BookUser, Building2, ClipboardList, Globe2, House, LogOut, Menu, MessageCircle, Plane,
  Ellipsis, Search, Send, ShieldCheck, UserCheck, UserCircle, UserPlus, Users, Wallet, X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hasEmployeePermission, type EmployeePermission } from '../../lib/employee-permissions';

const workerDirectory = '/employee/workers';
const agentDirectory = '/agent/candidates';
const agentList = { label: 'Agent List', to: '/agent-list', icon: BookUser, nested: true };
const profile = { label: 'My Account', to: '/profile', icon: UserCircle };
const navigationPermissions: Record<string, EmployeePermission> = {
  '/agent/send-cv': 'cv.export_send',
  '/agent/customers': 'customers.manage',
  '/agent-list': 'local_agents.manage',
  '/cash-flow': 'cash_flow.access',
};

const navigation = {
  ADMIN: [
    { label: 'Dashboard', to: '/admin', icon: House },
    { label: 'Workers', to: workerDirectory, icon: Users, nested: true },
    { label: 'Send CV', to: '/agent/send-cv', icon: Send },
    { label: 'Customers', to: '/agent/customers', icon: MessageCircle },
    agentList,
    { label: 'Cash Flow', to: '/cash-flow', icon: Wallet },
    { label: 'Employees', to: '/admin/employees', icon: UserCheck },
    { label: 'Companies & CV', to: '/admin/companies', icon: Building2 },
    { label: 'Activity Logs', to: '/admin/logs', icon: ClipboardList },
    profile,
  ],
  EMPLOYEE: [
    { label: 'Dashboard', to: '/employee', icon: House },
    { label: 'Workers', to: workerDirectory, icon: Users, nested: true },
    { label: 'Send CV', to: '/agent/send-cv', icon: Send },
    { label: 'Customers', to: '/agent/customers', icon: MessageCircle },
    agentList,
    { label: 'Cash Flow', to: '/cash-flow', icon: Wallet },
    profile,
  ],
  COMPANY: [
    { label: 'Dashboard', to: '/agent', icon: House },
    { label: 'Browse Workers', to: agentDirectory, icon: Users, nested: true },
    { label: 'My Placements', to: '/agent/placements', icon: ClipboardList },
    { label: 'Send CV', to: '/agent/send-cv', icon: Send },
    { label: 'My Customers', to: '/agent/customers', icon: MessageCircle },
    profile,
  ],
};

interface DashboardPageProps {
  className?: string;
  title: string;
  breadcrumb: string;
  description?: string;
  primaryAction?: ReactNode;
  hidePageHeader?: boolean;
  compactMain?: boolean;
  children: ReactNode;
}

const DashboardFrameContext = createContext<{
  isHome: boolean;
  desktop: boolean;
  setCompactMain: (compact: boolean) => void;
} | null>(null);

export function useDashboardDesktop() {
  return useContext(DashboardFrameContext)?.desktop ?? false;
}

function DashboardPage({
  title, breadcrumb, description, primaryAction, children, className,
  hidePageHeader = false, compactMain = false,
}: DashboardPageProps) {
  const { t } = useCompanyLocale();
  const { isHome, setCompactMain } = useContext(DashboardFrameContext) ?? {};
  useLayoutEffect(() => {
    if (!compactMain || !setCompactMain) return;
    setCompactMain(true);
    return () => setCompactMain(false);
  }, [compactMain, setCompactMain]);
  return <div className={compactMain ? `min-w-0 lg:h-full ${className ?? ''}` : className}>
    {!hidePageHeader && <div className="portal-page-title">
      {isHome && <span className="portal-title-icon"><House size={26} aria-hidden="true" /></span>}
      <div className="min-w-0 flex-1">
        {!isHome && <p className="portal-breadcrumb">{t(breadcrumb)}</p>}
        <h1>{t(title)}</h1>
        {description && <p className="portal-description">{t(description)}</p>}
      </div>
      {primaryAction && <div className="portal-page-actions">{primaryAction}</div>}
    </div>}
    {children}
  </div>;
}

export function DashboardShell(props: DashboardPageProps) {
  const frame = useContext(DashboardFrameContext);
  return frame ? <DashboardPage {...props} /> : <DashboardFrame><DashboardPage {...props} /></DashboardFrame>;
}

export function DashboardLayout() {
  const { user } = useAuth();
  const location = useLocation();
  const contents = <Suspense fallback={<p role="status" className="p-6 text-sm text-slate-500">Loading view…</p>}><Outlet /></Suspense>;
  const isPrintReport = location.pathname === '/cash-flow' && new URLSearchParams(location.search).get('view') === 'report';
  return user && !isPrintReport ? <DashboardFrame>{contents}</DashboardFrame> : contents;
}

function DashboardFrame({ children }: { children: ReactNode }) {
  const { user, company, logout } = useAuth();
  const { t, language, setLanguage, isAr } = useCompanyLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [compactMain, setCompactMain] = useState(false);
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const urlQuery = new URLSearchParams(location.search).get('search') ?? '';
  const [search, setSearch] = useState(urlQuery);

  useEffect(() => {
    setSearch(urlQuery);
    setMenuOpen(false);
    setSearchOpen(false);
    drawerTrigger.current = null;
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
      drawerTrigger.current?.focus({ preventScroll: true });
      drawerTrigger.current = null;
      return;
    }
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true });
  }, [searchOpen]);

  if (!user) return null;

  const allowedLink = ({ to }: { to: string }) => user.role !== 'EMPLOYEE' || !navigationPermissions[to]
    || hasEmployeePermission(user, navigationPermissions[to]);
  const items = (
    user.role === 'ADMIN'
      ? user.isSuperAdmin
        ? [
            ...navigation.ADMIN.slice(0, 3),
            { label: 'Admins', to: '/admin/admins', icon: ShieldCheck },
            ...navigation.ADMIN.slice(3),
          ]
        : navigation.ADMIN
      : navigation[user.role]).filter(allowedLink);
  const homePath = items[0].to;
  const isHome = location.pathname === homePath;
  const directory = user.role === 'COMPANY' ? agentDirectory : workerDirectory;
  const bottomItems = [
    { to: homePath, label: 'Dashboard', icon: House, end: true },
    { to: directory, label: 'Workers', icon: Users, end: false },
    ...(user.role === 'COMPANY' ? [
      { to: '/agent/placements', label: 'Placements', icon: ClipboardList, end: true },
      { to: '/agent/send-cv', label: 'Send CV', icon: Send, end: true },
    ] : [
      { to: '/agent/send-cv', label: 'Send CV', icon: Send, end: true },
      { to: '/cash-flow', label: 'Cash Flow', icon: Wallet, end: true },
    ]),
  ].filter(allowedLink);
  const roleLabel =
    user.role === 'ADMIN'
      ? user.isSuperAdmin
        ? 'Super Administrator'
        : 'Administrator'
      : { EMPLOYEE: 'Employee', COMPANY: 'Company' }[user.role];
  const accountName = user.role === 'COMPANY' ? company?.nameEn || user.fullName : user.fullName;
  const initials = accountName.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

  const sidebar = (mobile: boolean) => (
    <div className="portal-sidebar">
      <div className="portal-brand">
        <Link to={homePath} onClick={() => setMenuOpen(false)}>
          <span className="portal-brand-mark"><Globe2 aria-hidden="true" /></span>
          <span>Mother Overseas</span>
        </Link>
        {mobile && <button ref={closeRef} type="button" aria-label={t('Close navigation')} className="grid min-h-11 min-w-11 place-items-center"
          onClick={() => setMenuOpen(false)}><X size={20} /></button>}
      </div>
      {user.role !== 'ADMIN' && (
        <Link to="/profile" className="portal-sidebar-account" onClick={() => setMenuOpen(false)}>
          <span className="portal-avatar" aria-hidden="true">{initials}</span>
          <span className="min-w-0"><strong className="block truncate">{accountName}</strong><small>{t(roleLabel)}</small></span>
        </Link>
      )}
      <nav aria-label={t('Primary navigation')} className="portal-nav">
        {items.map(({ label, to, icon: Icon, ...item }) => {
          const nested = 'nested' in item && location.pathname !== '/employee/workers/new';
          return (
            <NavLink key={to} to={to} end={!nested} onClick={() => setMenuOpen(false)}>
              <Icon size={20} aria-hidden="true" />
              <span>{t(label)}</span>
            </NavLink>
          );
        })}
        <button type="button" onClick={async () => {
          await logout();
          navigate('/login');
        }}>
          <LogOut size={20} aria-hidden="true" /> <span>{t('Sign Out')}</span>
        </button>
      </nav>
      <div className="portal-sidebar-bottom">
        <div className="portal-sidebar-banner">
          <Plane aria-hidden="true" />
          <strong>{t('Connecting talent')}<br />{t('across the world')}</strong>
        </div>
        <div className="portal-sidebar-footer"><ShieldCheck size={17} aria-hidden="true" /> Mother Overseas</div>
      </div>
    </div>
  );

  return (
    <div className={"portal-shell"} dir={isAr ? 'rtl' : 'ltr'} lang={isAr ? 'ar' : 'en'}>
      <aside className={collapsed ? 'hidden' : 'hidden w-64 shrink-0 lg:block 2xl:w-[17rem]'}>
        <div className="sticky top-0 h-dvh">{sidebar(false)}</div>
      </aside>
      {menuOpen && (
        <div className="fixed inset-0 z-50 flex bg-[#081632]/65 lg:hidden" onClick={(event) => {
          if (event.target === event.currentTarget) setMenuOpen(false);
        }}>
          <aside id="portal-drawer" role="dialog" aria-modal="true" aria-label={t('Navigation menu')} className="portal-drawer h-dvh w-72 max-w-[88vw]">{sidebar(true)}</aside>
        </div>
      )}

      <div className={`flex min-w-0 flex-1 flex-col ${compactMain ? 'lg:h-dvh' : ''}`} inert={menuOpen || undefined}>
        <header className={compactMain ? 'portal-topbar shrink-0' : 'portal-topbar'}>
          <button type="button" className="portal-menu-button" aria-label={t('Toggle navigation')}
            aria-expanded={desktop ? !collapsed : menuOpen}
            onClick={event => {
              if (desktop) setCollapsed((value) => !value);
              else {
                drawerTrigger.current = event.currentTarget;
                setMenuOpen(true);
              }
            }}>
            <Menu size={23} aria-hidden="true" />
          </button>
          <button ref={searchToggle} type="button" className="portal-menu-button portal-mobile-search-toggle"
            aria-label={t(searchOpen ? 'Close worker search' : 'Open worker search')} aria-controls="portal-search-form" aria-expanded={searchOpen}
            onClick={() => setSearchOpen(open => !open)}>
            <Search size={21} aria-hidden="true" />
          </button>
          <form id="portal-search-form" className="portal-top-search" data-expanded={searchOpen} onSubmit={(event) => {
            event.preventDefault();
            const query = search.trim();
            navigate(query ? directory + '?' + new URLSearchParams({ search: query }) : directory);
          }}>
            <button type="submit" aria-label={t('Search workers')}><Search size={19} aria-hidden="true" /></button>
            <input ref={searchInput} aria-label={t('Search workers by name or code')} value={search}
              onChange={(event) => setSearch(event.target.value)} placeholder={t('Search workers by name or code…')}
              onKeyDown={event => {
                if (event.key === 'Escape' && searchOpen) {
                  setSearchOpen(false);
                  searchToggle.current?.focus();
                }
              }} />
          </form>
          {user.role === 'COMPANY' && <div role="group" aria-label={t('Interface language')} className="flex shrink-0 gap-1">
            <button type="button" aria-label="English" aria-pressed={language === 'EN'} onClick={() => setLanguage('EN')} className={`min-w-11 rounded-md px-2 py-2 text-sm ${language === 'EN' ? 'bg-blue-100 font-semibold' : ''}`}>
              <span className="sm:hidden">EN</span><span className="hidden sm:inline">English</span>
            </button>
            <button type="button" aria-label="العربية" aria-pressed={language === 'AR'} onClick={() => setLanguage('AR')} className={`min-w-11 rounded-md px-2 py-2 text-sm ${language === 'AR' ? 'bg-blue-100 font-semibold' : ''}`}>
              <span className="sm:hidden">عربي</span><span className="hidden sm:inline">العربية</span>
            </button>
          </div>}
          <Link to="/profile" className="portal-top-account" aria-label={t('My account')}>
            <span className="portal-avatar" aria-hidden="true">{initials}</span>
            <span className="hidden min-w-0 sm:block"><strong className="block max-w-44 truncate">{accountName}</strong><small>{t(roleLabel)}</small></span>
          </Link>
        </header>

        <main className={compactMain
          ? 'portal-main !px-2 !pt-2 !pb-[calc(var(--portal-mobile-nav-height)+0.75rem)] sm:!px-3 sm:!pt-3 lg:min-h-0 lg:overflow-auto lg:!p-3'
          : 'portal-main'}>
          <DashboardFrameContext.Provider value={{ isHome, desktop, setCompactMain }}>
            {children}
          </DashboardFrameContext.Provider>
        </main>
        <nav aria-label={t('Mobile navigation')} className="portal-bottom-nav lg:hidden"
          style={{ gridTemplateColumns: `repeat(${bottomItems.length + 1}, minmax(0, 1fr))` }}>
          {bottomItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}>
              <Icon size={20} aria-hidden="true" />
              <span>{t(label)}</span>
            </NavLink>
          ))}
          <button type="button" aria-expanded={menuOpen} aria-controls={menuOpen ? 'portal-drawer' : undefined}
            onClick={event => {
              drawerTrigger.current = event.currentTarget;
              setMenuOpen(true);
            }}>
            <Ellipsis size={20} aria-hidden="true" />
            <span>{t('More')}</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
