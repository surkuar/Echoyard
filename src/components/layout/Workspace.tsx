"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  appStorage,
  migrateLegacyStorage,
  useAppStore,
} from "@/store/useAppStore";
import { pruneResponses } from "@/lib/responseStore";
import Header from "./Header";
import Sidebar from "./Sidebar";
import RequestPane from "@/components/request/RequestPane";
import ResponsePane from "@/components/response/ResponsePane";
import FolderAuthDialog from "@/components/sidebar/FolderAuthDialog";
import CookieJarDialog from "@/components/cookies/CookieJarDialog";
import CollectionRunner from "@/components/runner/CollectionRunner";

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

  // Draggable split between request and response (percent of height).
  const [split, setSplit] = useState(50);
  const mainRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging.current || !mainRef.current) return;
      const rect = mainRef.current.getBoundingClientRect();
      const pct = ((e.clientY - rect.top) / rect.height) * 100;
      setSplit(Math.min(80, Math.max(20, pct)));
    };
    const onUp = () => {
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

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
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main ref={mainRef} className="flex min-w-0 flex-1 flex-col">
          <section style={{ height: `${split}%` }} className="min-h-0">
            <RequestPane />
          </section>
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize request and response panes"
            onPointerDown={() => {
              dragging.current = true;
              document.body.style.cursor = "row-resize";
              document.body.style.userSelect = "none";
            }}
            className="h-1 shrink-0 cursor-row-resize bg-line transition-colors hover:bg-brand-500"
          />
          <section className="min-h-0 flex-1">
            <ResponsePane />
          </section>
        </main>
      </div>
      <FolderAuthDialog />
      <CookieJarDialog />
      <CollectionRunner />
    </div>
  );
}
