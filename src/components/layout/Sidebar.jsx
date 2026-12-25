import React, { useEffect, useState } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { Bug, ChevronDown, ChevronRight, LogOut } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import BrandLogo from '../common/BrandLogo';
import ReportBugModal from '../bugs/ReportBugModal';
import Avatar from '../common/Avatar';
import { getNavigation, isWithin, OPEN_GROUPS } from './navigation';

const Sidebar = ({ isOpen, onClose }) => {
  const { profile, role, isFounder, isAdmin, logout } = useAuth();
  const [isReportBugModalOpen, setIsReportBugModalOpen] = useState(false);
  const { pathname } = useLocation();
  const [toggled, setToggled] = useState({}); // what the person opened or closed; everything else follows the page

  useEffect(() => {
    if (!isOpen) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [isOpen, onClose]);

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-always-black/80 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-black border-r border-neutral-800 flex flex-col justify-between transition-[transform,visibility] duration-200 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : 'invisible -translate-x-full lg:visible'
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-neutral-800 px-6">
          <BrandLogo size="default" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">

          {/* User Profile Summary Card (Clickable to /profile) */}
          <Link
            to="/profile"
            onClick={onClose}
            className="block p-3.5 mx-3 my-3 rounded-2xl bg-neutral-950 hover:bg-neutral-900 border border-neutral-800 hover:border-neutral-700 transition-all duration-250 cursor-pointer group shadow-sm hover:shadow-[0_4px_20px_rgba(0,0,0,0.4)] active:scale-[0.98]"
            title="View and Edit Profile"
          >
            <div className="flex items-center gap-3">
              <Avatar
                src={profile?.avatar_url}
                name={profile?.full_name}
                size="lg"
                rounded="rounded-xl"
                className="group-hover:border-neutral-500 transition-all duration-250 shadow-inner"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-white truncate group-hover:text-emerald-400 transition-colors duration-200">
                  {profile?.full_name || 'Team Member'}
                </p>
                <p className="text-[11px] text-neutral-400 truncate">
                  {profile?.email}
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-neutral-600 group-hover:text-white group-hover:translate-x-1 transition-all duration-200 shrink-0" />
            </div>
            <div className="mt-2.5 pt-2 border-t border-neutral-800/80 flex items-center justify-between">
              <span className="text-[9px] uppercase font-bold tracking-wider text-neutral-400">
                ROLE
              </span>
              <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-neutral-900 text-neutral-300 border border-neutral-700">
                {role}
              </span>
            </div>
          </Link>

          <nav aria-label="Main" className="space-y-2 px-3 pb-4">
            {getNavigation(role).map(([heading, links]) => {
              const isGroupOpen = toggled[heading] ?? (OPEN_GROUPS.includes(heading) || links.some((link) => isWithin(pathname, link)));
              return (
              <div key={heading}>
                <button type="button" aria-expanded={isGroupOpen} onClick={() => setToggled({ ...toggled, [heading]: !isGroupOpen })} className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-[11px] font-semibold text-neutral-400 transition-colors hover:text-white">
                  {heading}<ChevronDown className={`h-3.5 w-3.5 transition-transform motion-reduce:transition-none ${isGroupOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
                </button>
                {isGroupOpen && links.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={onClose}
                    className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${isActive ? 'bg-white text-black' : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </div>
              );
            })}
          </nav>
        </div>

        {/* Bottom Section: Quick Report Bug Button (Members Only) & Sign Out */}
        <div className="shrink-0 p-4 border-t border-neutral-800 space-y-2">
          {!isFounder && !isAdmin && (
            <button
              type="button"
              onClick={() => setIsReportBugModalOpen(true)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold text-red-400 bg-red-950/40 hover:bg-red-900/60 border border-red-800/60 rounded-xl transition-all duration-200 cursor-pointer shadow-sm btn-danger-smooth"
            >
              <Bug className="w-3.5 h-3.5" />
              <span>Report a Bug</span>
            </button>
          )}

          <button
            onClick={logout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-neutral-300 hover:text-white hover:bg-neutral-900 border border-neutral-800 hover:border-neutral-700 rounded-xl transition-all duration-200 active:scale-[0.98] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {isReportBugModalOpen && <ReportBugModal onClose={() => setIsReportBugModalOpen(false)} />}
    </>
  );
};

export default Sidebar;
