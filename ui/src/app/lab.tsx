// Which lab the person is looking at ('main' or 'sample') and what the shell knows about the site.
// Every screen passes `labId` in its payloads (resolvers check it). `lab.get` is built by 03.1; until then the shell
// works on 'main' and says what is missing instead of inventing state.
import { SITE_PAGE_KEY } from '@domain/forge-keys';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { LabId } from '@domain/types';
import { useRouter } from './router';
import { call, type AppErrorShape } from './api';

export interface LabInfo {
  sampleLoaded: boolean;
  hasOwnInstruments: boolean;
  health?: { confluenceConnected?: boolean; serviceDeskOk?: boolean; rovoEnabled?: boolean };
  [k: string]: unknown;
}

interface LabValue {
  labId: LabId;
  setLabId: (id: LabId) => void;
  info: LabInfo | null;
  infoError: AppErrorShape | null;
  refresh: () => Promise<void>;
}

const LabContext = createContext<LabValue | null>(null);
const KEY = 'asfound.lab';

export function LabProvider({ children }: { children: ReactNode }) {
  const {query} = useRouter();
  const [labId, setLabIdState] = useState<LabId>(() => {
    const q = query.get('lab');
    if(q === 'sample' || q === 'main') return q;
    try { return (localStorage.getItem(KEY) ?? localStorage.getItem(`${SITE_PAGE_KEY}.lab`)) === 'sample' ? 'sample' : 'main'; }
    catch { return 'main'; }
  });
  const [info, setInfo] = useState<LabInfo | null>(null);
  const [infoError, setInfoError] = useState<AppErrorShape | null>(null);

  const refresh = useCallback(async () => {
    const r = await call<LabInfo>('lab.get', { labId });
    if (r.ok) { setInfo(r.data); setInfoError(null); } else { setInfo(null); setInfoError(r.error); }
  }, [labId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const setLabId = (id: LabId) => {
    try { localStorage.setItem(KEY, id); } catch { /* restricted iframe */ }
    setLabIdState(id);
  };
  return <LabContext.Provider value={{ labId, setLabId, info, infoError, refresh }}>{children}</LabContext.Provider>;
}

export function useLab(): LabValue {
  const v = useContext(LabContext);
  if (!v) throw new Error('useLab outside LabProvider');
  return v;
}
