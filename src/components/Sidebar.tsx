import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BarChart3,
  Download,
  FileText,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { getInitials } from '../lib/format';

export type NavTab =
  | 'dashboard'
  | 'upload'
  | 'resumes'
  | 'downloads'
  | 'skills'
  | 'model'
  | 'standards';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  resumeCount: number;
  skillCount: number;
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  resumeCount,
  skillCount,
  user,
  authReady,
  authBusy,
  onSignIn,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  const navItems: { id: NavTab; label: string; icon: typeof Upload; count?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'upload', label: 'Upload', icon: Upload },
    { id: 'resumes', label: 'Resumes', icon: FileText, count: resumeCount },
    { id: 'downloads', label: 'Downloads', icon: Download },
    { id: 'skills', label: 'Skills', icon: Layers, count: skillCount },
    { id: 'model', label: 'Model', icon: BarChart3 },
    { id: 'standards', label: 'Standards', icon: ShieldCheck },
  ];

  const handleNav = (id: NavTab) => {
    onSelectTab(id);
    onCloseMobile();
  };

  const displayName = user?.displayName || user?.email?.split('@')[0] || 'Account';

  const content = (
    <div className="flex h-full flex-col bg-[#F3F0EA] border-r border-stone-200 w-60 shrink-0">
      <div className="h-14 px-5 flex items-center justify-between border-b border-stone-200 shrink-0">
        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className="inline-flex items-center gap-2 font-display text-lg font-bold italic tracking-tight text-slate-900 whitespace-nowrap shrink-0 pr-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A] rounded-sm"
        >
          <img
            src="/src/assets/images/docket_brand_logo_1797420025791.jpg"
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="w-9 h-9 object-contain shrink-0 mix-blend-multiply brightness-[1.03] contrast-[1.06]"
          />
          <span>Docket</span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="md:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md focus-visible:outline-2 focus-visible:outline-[#0F2A4A]"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Workspace" className="flex-1 px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 text-sm rounded-md transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A] ${
                isActive
                  ? 'bg-white text-slate-900 font-semibold border border-stone-200'
                  : 'text-slate-700 hover:text-slate-900 hover:bg-[#EAE5DC]/80 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className="w-4 h-4 shrink-0 text-[#B8860B]"
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span className="font-mono text-xs tabular-nums text-stone-500 ml-2 shrink-0">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-stone-200 shrink-0">
        {!authReady ? (
          <div className="h-10 rounded-md bg-stone-300/60 animate-pulse" aria-hidden="true" />
        ) : user ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {user.photoURL && !avatarFailed ? (
                <img
                  src={user.photoURL}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="w-8 h-8 rounded-full object-cover border border-stone-300 shrink-0"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="w-8 h-8 rounded-full bg-stone-200/80 text-slate-800 border border-stone-300 text-xs font-semibold flex items-center justify-center shrink-0"
                >
                  {getInitials(displayName)}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">{displayName}</p>
                {user.email && (
                  <p className="text-xs text-stone-600 truncate">{user.email}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              disabled={authBusy}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-300 hover:bg-[#FAF8F5] rounded-md transition-colors duration-150 disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
            >
              <LogOut className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
              Sign out
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onSignIn}
              disabled={authBusy}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150 disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              Sign in
            </button>
            <p className="text-xs text-stone-600 leading-snug">
              Sign in to save parsed resumes across sessions.
            </p>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden md:block shrink-0 relative z-10">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <button
            type="button"
            aria-label="Close navigation overlay"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-900/30"
          />
          <aside className="relative z-10 h-full">{content}</aside>
        </div>
      )}
    </>
  );
}
