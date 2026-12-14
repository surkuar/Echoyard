import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { NARROW_QUERY } from "@/lib/layout";
import { useAppStore } from "@/store/useAppStore";

/**
 * The sidebar as it is now: a column that can be hidden, or on narrow
 * windows a drawer that starts closed.
 */
export function useSidebar() {
  const narrow = useMediaQuery(NARROW_QUERY);
  const shown = useAppStore((s) => s.sidebarShown);
  const drawerOpen = useAppStore((s) => s.sidebarDrawerOpen);
  const setShown = useAppStore((s) => s.setSidebarShown);
  const setDrawerOpen = useAppStore((s) => s.setSidebarDrawerOpen);
  const open = narrow ? drawerOpen : shown;
  const setOpen = narrow ? setDrawerOpen : setShown;
  return { narrow, open, setOpen, toggle: () => setOpen(!open) };
}
