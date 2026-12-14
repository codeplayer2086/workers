import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BookUser, Building2, ClipboardList, Globe2, House, LogOut, Menu, MessageCircle, Plane,
  Search, Send, ShieldCheck, UserCheck, UserCircle, UserPlus, Users, Wallet, X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

const workerDirectory = '/employee/workers';
const agentDirectory = '/agent/candidates';
const agentList = { label: 'Agent List', to: '/agent-list', icon: BookUser, nested: true };
const profile = { label: 'My Account', to: '/profile', icon: UserCircle };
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

export function DashboardShell({
  title, breadcrumb, description, primaryAction, children, className,
}: {
  className?: string;
  title: string;
  breadcrumb: string;
  description?: string;
  primaryAction?: ReactNode;
  children: ReactNode;
}) {
  const { user, company, logout } = useAuth();
  const { t, language, setLanguage, isAr } = useCompanyLocale();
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
            ...navigation.ADMIN.slice(0, 3),
            { label: 'Admins', to: '/admin/admins', icon: ShieldCheck },
            ...navigation.ADMIN.slice(3),
          ]
        : navigation.ADMIN
      : navigation[user.role];
  const homePath = items[0].to;
  const isHome = location.pathname === homePath;
  const directory = user.role === 'COMPANY' ? agentDirectory : workerDirectory;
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
        {mobile && <button ref={closeRef} type="button" aria-label={t('Close navigation')} onClick={() => {
          setMenuOpen(false);
          toggleRef.current?.focus();
        }}><X size={20} /></button>}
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
    <div className={`portal-shell ${className || ''}`} dir={isAr ? 'rtl' : 'ltr'} lang={isAr ? 'ar' : 'en'}>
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
          <aside role="dialog" aria-modal="true" aria-label={t('Navigation menu')} className="h-dvh w-72 max-w-[88vw]">{sidebar(true)}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col" inert={menuOpen || undefined}>
        <header className="portal-topbar">
          <button ref={toggleRef} type="button" className="portal-menu-button" aria-label={t('Toggle navigation')}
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
            <button type="submit" aria-label={t('Search workers')}><Search size={19} aria-hidden="true" /></button>
            <input aria-label={t('Search workers by name or code')} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search workers by name or code…')} />
          </form>
          {user.role === 'COMPANY' && <div role="group" aria-label={t('Interface language')} className="flex shrink-0 gap-1"><button type="button" aria-pressed={language === 'EN'} onClick={() => setLanguage('EN')} className={`rounded-md px-2 py-2 text-sm ${language === 'EN' ? 'bg-blue-100 font-semibold' : ''}`}>English</button><button type="button" aria-pressed={language === 'AR'} onClick={() => setLanguage('AR')} className={`rounded-md px-2 py-2 text-sm ${language === 'AR' ? 'bg-blue-100 font-semibold' : ''}`}>العربية</button></div>}
          <Link to="/profile" className="portal-top-account" aria-label={t('My account')}>
            <span className="portal-avatar" aria-hidden="true">{initials}</span>
            <span className="hidden min-w-0 sm:block"><strong className="block max-w-44 truncate">{accountName}</strong><small>{t(roleLabel)}</small></span>
          </Link>
        </header>

        <main className="portal-main">
          <div className="portal-page-title">
            {isHome && <span className="portal-title-icon"><House size={26} aria-hidden="true" /></span>}
            <div className="min-w-0 flex-1">
              {!isHome && <p className="portal-breadcrumb">{t(breadcrumb)}</p>}
              <h1>{t(title)}</h1>
              {description && <p className="portal-description">{t(description)}</p>}
            </div>
            {primaryAction}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
