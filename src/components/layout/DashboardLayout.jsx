import React, { useState, useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import Navbar from './Navbar';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { RefreshLine } from '../common/loading';
import { DemoBar } from '../common/DemoBar';
import { OfflineBar } from '../common/OfflineBar';
import { ActiveAttendanceBanner } from '../meetings/ActiveAttendanceBanner';

const AICopilotDrawer = lazyWithRetry(() => import('../ai/AICopilotDrawer'), 'AICopilotDrawer');

const DashboardLayout = ({ title, children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const contentRef = useRef(null);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotMounted, setCopilotMounted] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const isChatPage = location.pathname.startsWith('/chat');

  // Lazily mount Copilot on first open so transitions play smoothly without destroying instance mid-animation
  useEffect(() => {
    if (copilotOpen && !copilotMounted) {
      setCopilotMounted(true);
    }
  }, [copilotOpen, copilotMounted]);

  // Settings sends people back here after they added an AI key.
  const { pathname, search, state } = location;
  const openCopilot = state?.openCopilot;
  useEffect(() => {
    if (!openCopilot) return;
    setCopilotOpen(true);
    navigate(pathname + search, { replace: true, state: null });
  }, [openCopilot, navigate, pathname, search]);

  // Global hotkey Ctrl+K / Alt+A to toggle Copilot
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (e.altKey && e.key.toLowerCase() === 'a')) {
        e.preventDefault();
        setCopilotOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const skipToContent = (event) => {
    event.preventDefault(); // the address keeps what the page wrote into it
    contentRef.current.focus();
  };

  return (
    <div className="min-h-screen bg-black flex text-neutral-100 relative">
      <a href="#content" onClick={skipToContent} className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black">Skip to the content</a>
      {/* Sidebar Navigation */}
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <Navbar
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          onToggleCopilot={() => setCopilotOpen(true)}
          title={title}
        />

        <DemoBar />
        <OfflineBar />
        <div className={isChatPage ? 'px-3 pt-3 empty:hidden' : 'px-3 pt-3 empty:hidden md:px-6 md:pt-6'}><ActiveAttendanceBanner /></div>

        <main id="content" ref={contentRef} tabIndex={-1} className={`outline-none flex-1 ${isChatPage ? 'p-0 overflow-hidden' : 'p-3 md:p-6 overflow-y-auto'} bg-black flex flex-col page-enter transition-all duration-300`}>
          {children || <Outlet />}
        </main>
      </div>

      {/* WhatsApp Meta-AI Style Floating Action Button (hidden on /chat) */}
      {!isChatPage && (
        <div className="fixed bottom-6 right-6 z-40">
          {/* Ambient Glow Aura */}
          <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-purple-600 to-cyan-400 blur-md opacity-45 animate-ai-aura pointer-events-none" />

          <button
            type="button"
            onClick={() => setCopilotOpen(true)}
            className="relative w-12 h-12 min-w-[48px] min-h-[48px] max-w-[48px] max-h-[48px] rounded-full bg-gradient-to-tr from-purple-600 via-indigo-500 to-cyan-400 p-[2px] shadow-[0_4px_24px_rgba(99,102,241,0.5)] hover:shadow-[0_6px_32px_rgba(168,85,247,0.75)] hover:scale-110 active:scale-95 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] flex items-center justify-center cursor-pointer group ai-gradient-border"
            title="TeamSinc AI Copilot (Ctrl + K)"
            aria-label="Open AI Copilot"
          >
            <div className="w-full h-full bg-neutral-950 rounded-full overflow-hidden flex items-center justify-center p-0.5">
              <img
                src="/ai-logo.png"
                alt="AI Copilot"
                className="w-full h-full object-cover object-center rounded-full group-hover:scale-110 transition-transform duration-300 select-none pointer-events-none"
              />
            </div>

            {/* Live Indicator Dot */}
            <span className="absolute top-0 right-0 w-3 h-3 bg-emerald-400 border-2 border-neutral-950 rounded-full shadow-sm" />
          </button>
        </div>
      )}

      {/* AI Copilot Drawer (dynamically loaded on first open, transitions smoothly on open/close) */}
      {(copilotOpen || copilotMounted) && (
        <React.Suspense fallback={<RefreshLine />}>
          <AICopilotDrawer
            isOpen={copilotOpen}
            onClose={() => setCopilotOpen(false)}
          />
        </React.Suspense>
      )}
    </div>
  );
};

export default DashboardLayout;
