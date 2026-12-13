import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode,
} from 'react';
import { Icon, type IconName } from './Icon';
import { StateSign } from './display';

/* ---------- Button ---------- */

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger';

export function Button({
  variant = 'secondary', size = 'm', icon, pending, pendingLabel, block, children, className = '', ...rest
}: {
  variant?: Variant; size?: 'm' | 'l'; icon?: IconName; pending?: boolean; pendingLabel?: ReactNode; block?: boolean;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`bt-btn bt-btn--${variant} bt-btn--${size} ${block ? 'bt-btn--block' : ''} ${className}`}
      aria-busy={pending || undefined}
      aria-disabled={pending || rest.disabled || undefined}
      {...rest}
      onClick={pending ? undefined : rest.onClick}
    >
      {pending ? <span className="bt-btn__pen" aria-hidden="true" /> : icon ? <Icon name={icon} size={18} /> : null}
      <span>{pending ? pendingLabel ?? children : children}</span>
    </button>
  );
}

/* ---------- Text and number fields ---------- */

export function Field({
  label, hint, error, unit, id, className = '', ...rest
}: { label: ReactNode; hint?: ReactNode; error?: ReactNode; unit?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId();
  const fid = id ?? auto;
  const msg = `${fid}-msg`;
  return (
    <div className={`bt-field ${error ? 'is-invalid' : ''} ${className}`}>
      <label htmlFor={fid} className="bt-field__label">{label}</label>
      <div className="bt-field__box">
        <input id={fid} aria-invalid={!!error || undefined} aria-describedby={hint || error ? msg : undefined} {...rest} />
        {unit ? <span className="bt-field__unit" aria-hidden="true">{unit}</span> : null}
      </div>
      {error ? (
        <p id={msg} className="bt-field__msg bt-field__msg--error"><StateSign kind="out-of-tolerance" size={14} />{error}</p>
      ) : hint ? (
        <p id={msg} className="bt-field__msg">{hint}</p>
      ) : null}
    </div>
  );
}

/* ---------- Select (custom listbox with full keyboard) ---------- */

export interface Option { value: string; label: string; detail?: string }

export function Select({
  label, options, value, onChange, hint, forceOpen,
}: { label: string; options: Option[]; value: string; onChange: (v: string) => void; hint?: string; forceOpen?: boolean }) {
  const [open, setOpen] = useState(!!forceOpen);
  const [active, setActive] = useState(Math.max(0, options.findIndex((o) => o.value === value)));
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open || forceOpen) return;
    const close = (e: MouseEvent) => {
      if (!btn.current?.parentElement?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, forceOpen]);

  useEffect(() => { if (open && !forceOpen) list.current?.focus(); }, [open, forceOpen]);

  const commit = (i: number) => {
    onChange(options[i].value);
    if (!forceOpen) { setOpen(false); btn.current?.focus(); }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); commit(active); }
    else if (e.key === 'Escape' || e.key === 'Tab') { if (!forceOpen) { setOpen(false); btn.current?.focus(); } }
  };

  return (
    <div className={`bt-field bt-select ${open ? 'is-open' : ''}`}>
      <span className="bt-field__label" id={`${id}-l`}>{label}</span>
      <button
        ref={btn}
        type="button"
        className="bt-field__box bt-select__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-l ${id}-v`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}
      >
        <span id={`${id}-v`} className="bt-select__value">{current?.label ?? 'Choose'}</span>
        <Icon name="chevron" size={18} className="bt-select__chev" />
      </button>
      {hint ? <p className="bt-field__msg">{hint}</p> : null}
      {open ? (
        <ul
          ref={list}
          className="bt-menu bt-select__menu"
          role="listbox"
          tabIndex={-1}
          aria-labelledby={`${id}-l`}
          aria-activedescendant={`${id}-o${active}`}
          onKeyDown={onKey}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={o.value === value}
              className={`bt-menu__item ${i === active ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(i)}
            >
              <span className="bt-menu__text">
                <span>{o.label}</span>
                {o.detail ? <span className="bt-label">{o.detail}</span> : null}
              </span>
              {o.value === value ? <Icon name="check" size={18} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ---------- Segmented control: the selected segment slides under stable labels ---------- */

export function Segmented({ label, options, value, onChange }: { label: string; options: Option[]; value: string; onChange: (v: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState({ x: 0, w: 0 });
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    if (el) setInd({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value]);
  const move = (dir: number) => {
    const i = options.findIndex((o) => o.value === value);
    const n = (i + dir + options.length) % options.length;
    onChange(options[n].value);
    wrap.current?.querySelectorAll<HTMLButtonElement>('button')[n]?.focus();
  };
  return (
    <div className="bt-seg" role="radiogroup" aria-label={label} ref={wrap}>
      <span className="bt-seg__ind" style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} aria-hidden="true" />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          className="bt-seg__opt"
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
            if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- Tabs: the app's own navigation inside the Jira page ---------- */

export function Tabs({ tabs, value, onChange, label }: { tabs: { value: string; label: string; count?: number }[]; value: string; onChange: (v: string) => void; label: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState({ x: 0, w: 0 });
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (el) setInd({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value]);
  return (
    <div className="bt-tabs" role="tablist" aria-label={label} ref={wrap}>
      {tabs.map((t, i) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={t.value === value}
          tabIndex={t.value === value ? 0 : -1}
          className="bt-tabs__tab"
          onClick={() => onChange(t.value)}
          onKeyDown={(e) => {
            const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
            if (n === null) return;
            e.preventDefault();
            const k = (n + tabs.length) % tabs.length;
            onChange(tabs[k].value);
            wrap.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[k]?.focus();
          }}
        >
          {t.label}
          {t.count ? <span className="bt-tabs__count">{t.count}</span> : null}
        </button>
      ))}
      <span className="bt-tabs__ind" style={{ transform: `translateX(${ind.x}px)`, width: ind.w }} aria-hidden="true" />
    </div>
  );
}

/* ---------- Checkbox ---------- */

export function Checkbox({ label, detail, checked, onChange, disabled }: { label: ReactNode; detail?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <label className={`bt-check ${disabled ? 'is-disabled' : ''}`} htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="bt-check__box" aria-hidden="true"><Icon name="check" size={16} strokeWidth={2.25} /></span>
      <span className="bt-check__text">
        <span>{label}</span>
        {detail ? <span className="bt-label">{detail}</span> : null}
      </span>
    </label>
  );
}
