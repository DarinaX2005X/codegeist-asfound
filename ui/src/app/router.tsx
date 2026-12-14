// Routing inside the Forge full page. Paths are relative to the app URL (/jira/apps/<app>/<env>); the sidebar pages
// in the manifest (board, calendar, deviations, settings) land on the same paths. Outside Forge it uses window.history.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

interface HistoryLike {
  location: { pathname: string; search?: string };
  push(path: string): void;
  replace(path: string): void;
  listen(cb: (location: { pathname: string; search?: string }) => void): () => void;
}

async function createAppHistory(): Promise<HistoryLike> {
  try {
    const { view } = await import('@forge/bridge');
    const h = await view.createHistory();
    return {
      location: h.location,
      push: (p) => h.push(p),
      replace: (p) => h.replace(p),
      listen: (cb) => h.listen((location) => cb(location)),
    };
  } catch {
    const listeners = new Set<(l: { pathname: string; search?: string }) => void>();
    const notify = () => listeners.forEach((cb) => cb({ pathname: window.location.pathname, search: window.location.search }));
    window.addEventListener('popstate', notify);
    return {
      get location() { return { pathname: window.location.pathname, search: window.location.search }; },
      push: (p) => { window.history.pushState(null, '', p); notify(); },
      replace: (p) => { window.history.replaceState(null, '', p); notify(); },
      listen: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    };
  }
}

/** Route table: path pattern -> screen key. The screens live in ui/src/routes/<key>/. */
export const ROUTES = [
  { pattern: '/board', screen: 'board' },
  { pattern: '/calendar', screen: 'calendar' },
  { pattern: '/deviations', screen: 'deviations' },
  { pattern: '/settings', screen: 'settings' },
  { pattern: '/welcome', screen: 'welcome' },
  { pattern: '/import', screen: 'import' },
  { pattern: '/instrument/:id', screen: 'instrument' },
  { pattern: '/impact/:eventId', screen: 'impact' },
  { pattern: '/deviation/:id', screen: 'deviation' },
] as const;
export type ScreenKey = (typeof ROUTES)[number]['screen'];

export interface Match {
  screen: ScreenKey | null;
  params: Record<string, string>;
  path: string;
  query: URLSearchParams;
}

export function match(pathname: string, search = ''): Match {
  const path = pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(search);
  for (const r of ROUTES) {
    const a = r.pattern.split('/');
    const b = path.split('/');
    if (a.length !== b.length) continue;
    const params: Record<string, string> = {};
    if (a.every((seg, i) => (seg.startsWith(':') ? ((params[seg.slice(1)] = decodeURIComponent(b[i])), true) : seg === b[i]))) {
      return { screen: r.screen, params, path, query };
    }
  }
  return { screen: null, params: {}, path, query };
}

interface RouterValue extends Match {
  navigate: (to: string, opts?: { replace?: boolean }) => void;
}
const RouterContext = createContext<RouterValue | null>(null);

export function RouterProvider({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<HistoryLike | null>(null);
  const [location, setLocation] = useState<{ pathname: string; search?: string }>({ pathname: '/' });

  useEffect(() => {
    let unlisten = () => {};
    createAppHistory().then((h) => {
      setHistory(h);
      setLocation({ ...h.location });
      unlisten = h.listen((l) => setLocation({ ...l }));
    });
    return () => unlisten();
  }, []);

  const value = useMemo<RouterValue>(() => ({
    ...match(location.pathname, location.search),
    navigate: (to, opts) => {
      if (!history) return;
      if (opts?.replace) history.replace(to);
      else history.push(to);
    },
  }), [history, location]);

  if (!history) return null;
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterValue {
  const v = useContext(RouterContext);
  if (!v) throw new Error('useRouter outside RouterProvider');
  return v;
}

export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  const { navigate } = useRouter();
  return (
    <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); navigate(to); }}>
      {children}
    </a>
  );
}
