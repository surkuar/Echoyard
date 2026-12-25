"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  appStorage,
  migrateLegacyStorage,
  useAppStore,
} from "@/store/useAppStore";
import { pruneResponses } from "@/lib/responseStore";
import { startWorkspaceSync } from "@/store/workspaceSync";
import WorkspaceNotices from "./WorkspaceNotices";
import Header from "./Header";
import Sidebar from "./Sidebar";
import Splitter from "./Splitter";
import { useSidebar } from "./useSidebar";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { PANE_SPLIT, SIDEBAR_WIDTH, WIDE_QUERY } from "@/lib/layout";
import { cn } from "@/lib/utils";
import RequestPane from "@/components/request/RequestPane";
import ResponsePane from "@/components/response/ResponsePane";
import FolderSettingsDialog from "@/components/sidebar/FolderSettingsDialog";
import SpecSyncDialog from "@/components/import/SpecSyncDialog";
import CookieJarDialog from "@/components/cookies/CookieJarDialog";
import CollectionRunner from "@/components/runner/CollectionRunner";
import Shortcuts from "./Shortcuts";
import CompareDialog from "@/components/response/CompareDialog";

/** The 3-pane workspace: sidebar | (request builder / response viewer). */
export default function Workspace() {
  const theme = useAppStore((s) => s.theme);
  const setResolvedTheme = useAppStore((s) => s.setResolvedTheme);
  const storageError = useAppStore((s) => s.storageError);
  const [hydrated, setHydrated] = useState(false);

  // Load persisted state from localStorage once we're in the browser.
  useEffect(() => {
    migrateLegacyStorage();
    Promise.resolve(useAppStore.persist.rehydrate()).then(() => {
      setHydrated(true);
      // Clear out saved responses left behind, e.g. by another browser tab.
      void pruneResponses(useAppStore.getState().history.map((h) => h.id));
    });
    // Mock servers live on the server, not in localStorage.
    void useAppStore.getState().loadMocks();

    // Saves are batched, so write anything pending before the page goes away.
    const onHide = () => {
      if (document.visibilityState === "hidden") appStorage.flush();
    };
    window.addEventListener("pagehide", appStorage.flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", appStorage.flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  // With a workspace folder, the files hold collections and environments.
  useEffect(() => {
    if (hydrated) return startWorkspaceSync();
  }, [hydrated]);

  // Apply the theme; in "system" mode, follow the OS setting live.
  useEffect(() => {
    if (!hydrated) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.classList.toggle("dark", resolved === "dark");
      setResolvedTheme(resolved);
    };
    apply();
    if (theme !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme, hydrated, setResolvedTheme]);

  const sidebar = useSidebar();
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const setDrawerOpen = useAppStore((s) => s.setSidebarDrawerOpen);
  const wide = useMediaQuery(WIDE_QUERY);
  const columns = useAppStore((s) => s.sideBySide) && wide;
  const split = useAppStore((s) => s.paneSplit);
  const setSplit = useAppStore((s) => s.setPaneSplit);
  const mainRef = useRef<HTMLElement>(null);
  const drawer = sidebar.narrow && sidebar.open;

  // Ctrl/Cmd+B shows or hides the sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An editor that uses the keys itself has already handled them.
      if (e.defaultPrevented || e.shiftKey || e.altKey) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        sidebar.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // A drawer left open shouldn't come back after the window was widened.
  useEffect(() => {
    if (!sidebar.narrow) setDrawerOpen(false);
  }, [sidebar.narrow, setDrawerOpen]);

  if (!hydrated) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
        <span className="h-3 w-3 animate-pulse rounded-full bg-brand-500" />
        Loading workspace…
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <Header />
      {storageError && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {storageError}
        </div>
      )}
      <WorkspaceNotices />
      <div className="relative flex min-h-0 flex-1">
        {drawer && (
          <div
            aria-hidden
            onClick={() => sidebar.setOpen(false)}
            className="absolute inset-0 z-10 bg-black/40"
          />
        )}
        {/* Kept mounted while hidden, so it remembers its tab and folders. */}
        <div
          style={{ width: sidebarWidth }}
          onKeyDown={(e) => {
            // Escape in a text box belongs to the box.
            if (drawer && e.key === "Escape" && e.target instanceof HTMLElement)
              if (e.target.tagName !== "INPUT") sidebar.setOpen(false);
          }}
          className={cn(
            "flex max-w-[85vw] shrink-0",
            sidebar.narrow && "absolute inset-y-0 left-0 z-20 shadow-2xl",
            !sidebar.open && "hidden",
          )}
        >
          <Sidebar />
        </div>
        {sidebar.open && !sidebar.narrow && (
          <Splitter
            axis="x"
            label="Resize sidebar"
            value={sidebarWidth}
            limits={SIDEBAR_WIDTH}
            step={16}
            fromPointer={(e) => e.clientX}
            onChange={setSidebarWidth}
          />
        )}
        <main
          ref={mainRef}
          inert={drawer}
          className={cn("flex min-w-0 flex-1", !columns && "flex-col")}
        >
          <section
            style={{ flexBasis: `${split}%` }}
            className="@container min-h-0 min-w-0 shrink-0 grow-0"
          >
            <RequestPane />
          </section>
          <Splitter
            axis={columns ? "x" : "y"}
            label="Resize request and response panes"
            value={split}
            limits={PANE_SPLIT}
            step={2}
            fromPointer={(e) => {
              const rect = mainRef.current!.getBoundingClientRect();
              return columns
                ? ((e.clientX - rect.left) / rect.width) * 100
                : ((e.clientY - rect.top) / rect.height) * 100;
            }}
            onChange={setSplit}
          />
          <section className="@container min-h-0 min-w-0 flex-1">
            <ResponsePane />
          </section>
        </main>
      </div>
      <FolderSettingsDialog />
      <SpecSyncDialog />
      <CookieJarDialog />
      <CollectionRunner />
      <CompareDialog />
      <Shortcuts />
    </div>
  );
}
