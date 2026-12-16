import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/* ---------- Dialog: focus is trapped and returned; Escape cancels ---------- */

export function Dialog({
  title, children, onClose, footer, inline,
}: { title: ReactNode; children: ReactNode; onClose: () => void; footer: ReactNode; inline?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (inline) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    const focusables = () => [...el.querySelectorAll<HTMLElement>('button, [href], input, textarea, summary, [tabindex]:not([tabindex="-1"])')].filter(item=>!item.matches(':disabled') && item.getClientRects().length);
    focusables()[0]?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key === 'Tab') {
        const f = focusables();
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [inline]);

  const box = (
    <div className="bt-dialog" role="dialog" aria-modal={!inline} aria-labelledby="bt-dialog-title" ref={ref}>
      <div className="bt-dialog__head">
        <h2 id="bt-dialog-title" className="bt-heading">{title}</h2>
        <button type="button" className="bt-iconbtn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className="bt-dialog__body">{children}</div>
      <div className="bt-dialog__foot">{footer}</div>
    </div>
  );
  if (inline) return box;
  return <div className="bt-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>{box}</div>;
}

/* ---------- Toast: appears beside the action it acknowledges, with Undo ---------- */

export function Toast({ children, onUndo, icon = 'check' }: { children: ReactNode; onUndo?: () => void; icon?: IconName }) {
  return (
    <div className="bt-toast" role="status" aria-live="polite">
      <Icon name={icon} size={18} />
      <span>{children}</span>
      {onUndo ? <button type="button" className="bt-toast__undo" onClick={onUndo}><Icon name="undo" size={16} />Undo</button> : null}
    </div>
  );
}

/* ---------- Menu: commands grouped by consequence; destructive last, apart ---------- */

export interface MenuGroup { items: { label: string; icon: IconName; detail?: string; danger?: boolean; onSelect?: () => void }[] }

export function Menu({ head, groups }: { head?: ReactNode; groups: MenuGroup[] }) {
  return (
    <div className="bt-menu bt-menu--static" role="menu">
      {head ? <div className="bt-menu__head">{head}</div> : null}
      {groups.map((g, gi) => (
        <div className="bt-menu__group" role="group" key={gi}>
          {g.items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={`bt-menu__item ${it.danger ? 'is-danger' : ''}`}
              onClick={it.onSelect}
            >
              <Icon name={it.icon} size={18} />
              <span className="bt-menu__text">
                <span>{it.label}</span>
                {it.detail ? <span className="bt-label">{it.detail}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
