'use client';

import React, { useState, useEffect } from 'react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import { cn } from '@/lib/utils';
import { useSession } from '@/lib/auth-client';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [sessionRetryCount, setSessionRetryCount] = useState(0);
  const { data: session, isPending, error: sessionError, refetch } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (!isPending && !session) {
      if (!sessionError) {
        window.location.href = '/login';
      } else if (sessionRetryCount < 2) {
        const timer = setTimeout(() => {
          setSessionRetryCount((c) => c + 1);
          refetch();
        }, 1500 * (sessionRetryCount + 1));
        return () => clearTimeout(timer);
      }
    }
  }, [session, isPending, sessionError, sessionRetryCount, refetch]);

  // Close mobile sidebar on route change or resize to desktop
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setIsMobileOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Prevent body scroll when mobile sidebar is open
  useEffect(() => {
    if (isMobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [isMobileOpen]);

  if (isPending) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-10 h-10 text-primary animate-spin" />
          <p className="text-sm font-semibold text-text-secondary">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    if (sessionError) {
      if (sessionRetryCount < 2) {
        return (
          <div className="flex h-screen w-screen items-center justify-center bg-slate-50">
            <div className="flex flex-col items-center gap-3 text-center px-4">
              <Loader2 className="w-10 h-10 text-primary animate-spin" />
              <p className="text-sm font-semibold text-text-secondary">
                Slow network detected — reconnecting session...
              </p>
            </div>
          </div>
        );
      }

      return (
        <div className="flex h-screen w-screen items-center justify-center bg-slate-50 px-4">
          <div className="max-w-sm w-full rounded-2xl bg-white p-6 shadow-sm border border-slate-200 text-center space-y-4">
            <p className="text-sm font-semibold text-slate-800">
              Could not verify your session on this network.
            </p>
            <p className="text-xs text-slate-500">
              Your connection appears slow or temporarily unavailable.
            </p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => {
                  setSessionRetryCount(0);
                  refetch();
                }}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                Retry Connection
              </button>
              <button
                type="button"
                onClick={() => { window.location.href = '/login'; }}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Go to Login
              </button>
            </div>
          </div>
        </div>
      );
    }
    return null;
  }

  return (
    <div className="flex h-screen bg-slate-100 w-full overflow-hidden">
      {/* Desktop sidebar — hidden on mobile */}
      <div className="hidden lg:block">
        <Sidebar
          isCollapsed={isCollapsed}
          setIsCollapsed={setIsCollapsed}
          onNavigate={() => {}}
        />
      </div>

      {/* Mobile sidebar overlay */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          onClick={() => setIsMobileOpen(false)}
        >
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          {/* Sidebar drawer */}
          <div
            className="absolute left-0 top-0 h-full w-72 animate-slide-in-left"
            onClick={(e) => e.stopPropagation()}
          >
            <Sidebar
              isCollapsed={false}
              setIsCollapsed={() => {}}
              isMobile
              onNavigate={() => setIsMobileOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Main content */}
      <div id="main-scroll-container" className="flex-1 flex flex-col h-screen relative overflow-y-auto scroll-smooth">
        <Topbar
          onMobileMenuToggle={() => setIsMobileOpen(!isMobileOpen)}
          isSidebarCollapsed={isCollapsed}
          onSidebarToggle={() => setIsCollapsed(prev => !prev)}
        />
        <main className="flex-1 p-3 sm:p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
