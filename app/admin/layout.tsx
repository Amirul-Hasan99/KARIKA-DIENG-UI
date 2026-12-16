"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { BrandLogoIcon } from "@/components/ui/BrandLogo";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isLoginPage = pathname === "/admin/login";
  const [isVerifying, setIsVerifying] = useState(!isLoginPage);

  useEffect(() => {
    if (isLoginPage) return;

    const forceLogoutAndRedirect = async (reason?: string) => {
      try {
        sessionStorage.removeItem("dioleh2_tab_auth");
      } catch {}
      try {
        await fetch("/api/admin/logout", { method: "POST", keepalive: true });
      } catch {}
      window.location.replace(reason ? `/admin/login?reason=${reason}` : "/admin/login");
    };

    // 1. Validate session against backend cookie on mount
    let isMounted = true;
    const verifySession = async () => {
      try {
        const res = await fetch("/api/admin/session", {
          method: "GET",
          headers: { "Cache-Control": "no-cache" },
          cache: "no-store",
        });

        if (!res.ok) {
          await forceLogoutAndRedirect();
          return;
        }

        if (isMounted) {
          setIsVerifying(false);
        }
      } catch {
        await forceLogoutAndRedirect();
      }
    };

    void verifySession();

    // 2. Anti-bfcache (Back-Forward Cache): re-verify session if restored from cache
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void verifySession();
      }
    };
    window.addEventListener("pageshow", handlePageShow);

    // 3. Browser Back/Forward (Undo/Redo) history guard
    const handlePopState = () => {
      void verifySession();
    };
    window.addEventListener("popstate", handlePopState);

    // 4. Inactivity auto-lock (60 minutes)
    let timeoutId: NodeJS.Timeout;
    const resetTimer = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        void forceLogoutAndRedirect("timeout");
      }, 60 * 60 * 1000);
    };

    const userEvents = ["mousedown", "keydown", "scroll", "touchstart"];
    userEvents.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("popstate", handlePopState);
      userEvents.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [isLoginPage]);

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (isVerifying) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#f8f7f2] text-[#292a23]">
        <div className="flex flex-col items-center gap-3">
          <span className="flex h-14 w-20 items-center justify-center shrink-0 rounded-2xl overflow-hidden shadow-md border border-[#1b3d2b]/25 bg-[#163826] animate-pulse">
            <img src="/images/logo-d-oleh2.webp" alt="D OLEH-OLEH" className="h-full w-full object-cover rounded-2xl" />
          </span>
          <p className="text-sm font-semibold text-slate-700">
            Memverifikasi keamanan sesi admin D OLEH - OLEH...
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

