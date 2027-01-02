import { Link, useLocation } from 'react-router-dom';
import { BrandMark } from './BrandMark';
import type { PiUser } from '../utils/piSdk';

interface HeaderProps {
  user: PiUser | null;
  onSignOut: () => void;
}

const NAV_LINKS: { to: string; label: string; mobileLabel?: string }[] = [
  { to: '/', label: 'Home' },
  { to: '/host', label: 'Host Room' },
  { to: '/room/DEMO26/play', label: 'Party Suite', mobileLabel: 'Party' },
  { to: '/leagues', label: 'Leagues' },
  { to: '/pricing', label: 'Passes' },
];

export function Header({ user, onSignOut }: HeaderProps) {
  const { pathname } = useLocation();

  return (
    <header className="safe-top sticky top-0 z-40 border-b border-[#14162B]/10 bg-[#FAF8F5]/95 backdrop-blur-md">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[#14162B] focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:gap-3">
        <Link
          to="/"
          className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl sm:gap-2.5 sm:pr-2 text-[#14162B] focus:outline-2 focus:outline-[#F05A3B]"
        >
          <BrandMark size={36} />
          <div className="leading-tight">
            <span className="block text-base font-extrabold tracking-tight">GatherRoom</span>
            <span className="block text-xs font-medium text-[#525870]">Live Event OS</span>
          </div>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((item) => {
            const active = item.to === '/' ? pathname === '/' : pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={
                  'inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-sm font-semibold transition ' +
                  (active
                    ? 'bg-[#14162B] text-white'
                    : 'text-[#14162B] hover:bg-[#14162B]/5')
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex min-w-0 items-center gap-2">
          {user ? (
            <div className="flex min-w-0 items-center gap-2">
              <span
                data-testid="header-username"
                title={'@' + user.username}
                className="block min-w-0 max-w-[12rem] truncate rounded-full bg-[#10B981]/15 px-2 py-1.5 sm:px-3 text-xs font-bold text-[#065F46]"
              >
                @{user.username}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-[#14162B]/15 px-2 sm:px-3 text-xs font-semibold text-[#14162B] hover:bg-[#14162B]/5"
              >
                Sign out
              </button>
            </div>
          ) : (
            <Link
              to="/host"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#F05A3B] px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-[#D94527]"
            >
              Launch Room
            </Link>
          )}
        </div>
      </div>

      {/* Mobile horizontal nav bar (true centered, zero overflow, >=44px targets) */}
      <nav
        aria-label="Mobile navigation"
        className="mx-auto grid max-w-6xl grid-cols-5 border-t border-[#14162B]/8 px-2 py-1 md:hidden"
      >
        {NAV_LINKS.map((item) => {
          const active = item.to === '/' ? pathname === '/' : pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              aria-label={item.mobileLabel ? item.label : undefined}
              className={
                'flex min-h-[44px] items-center justify-center rounded-lg px-1 text-center text-xs font-bold transition ' +
                (active ? 'bg-[#14162B] text-white' : 'text-[#525870] hover:text-[#14162B]')
              }
            >
              {item.mobileLabel ? (
                <span aria-hidden="true" className="whitespace-nowrap">{item.mobileLabel}</span>
              ) : (
                <span className="whitespace-nowrap">{item.label}</span>
              )}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
