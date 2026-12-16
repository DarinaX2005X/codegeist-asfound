import { createPortal } from 'react-dom';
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

export interface Option { value: string; label: string; detail?: string; disabled?: boolean }

interface SelectProps {
  label: string;
  options: Option[];
  value: string;
  onChange: (value:string) => void;
  hint?: string;
  forceOpen?: boolean;
  disabled?: boolean;
  hideLabel?: boolean;
  editable?: boolean;
  id?: string;
}

/** Keep popups out of scrolling fieldsets and inside modal booking dialogs.
 * A project code can be typed from scratch. All other pickers commit only enabled choices. */
export function Select({ label, options, value, onChange, hint, forceOpen, disabled, hideLabel, editable, id:explicit }: SelectProps) {
  const [open, setOpen] = useState(!!forceOpen);
  const [active, setActive] = useState(-1);
  const [search, setSearch] = useState('');
  const auto=useId();
  const id=explicit || auto;
  const trigger = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLInputElement>(null);
  const current = options.find(o => o.value===value);
  const searchable = !editable && options.length>=7;
  const filtered = options.filter(o=>(o.label+' '+(o.detail || '')).toLowerCase().includes(search.trim().toLowerCase()));
  const keys = filtered.map((o,i)=>o.disabled?-1:i).filter(i=>i>=0);
  const selected=filtered.findIndex(o=>o.value===value && !o.disabled);
  const index=keys.includes(active)?active:selected>=0?selected:keys[0]??-1;
  const anchor=()=>trigger.current?.querySelector<HTMLElement>('button,input');
  const close=(focus=false)=>{
    if(!forceOpen)setOpen(false);
    setSearch(''); setActive(-1);
    if(focus)anchor()?.focus({preventScroll:true});
  };
  const commit=(i:number)=>{
    const choice=filtered[i];
    if(!choice || choice.disabled)return;
    if(editable || value!==choice.value)onChange(choice.value);
    close(true);
  };
  useLayoutEffect(()=>{
    if(!open||forceOpen)return;
    const button=anchor(), panel=popup.current;
    if(!button || !panel)return;
    const place=()=>{
      const r=button.getBoundingClientRect();
      const w=Math.min(Math.max(240,r.width),document.documentElement.clientWidth-24);
      const space=window.innerHeight-r.bottom-20;
      const above=space<Math.min(325,options.length*52+54) && r.top>space;
      panel.style.width=w+'px';
      panel.style.left=Math.max(12,Math.min(r.left,document.documentElement.clientWidth-w-12))+'px';
      const available=Math.max(80,Math.min(355,above?r.top-20:space));
      const list=panel.querySelector('ul');
      const head=panel.querySelector<HTMLElement>('.af-options-query');
      let height=12+(head?head.offsetHeight+4:0);
      if(list)for(const row of list.children){
        const h=(row as HTMLElement).offsetHeight;
        if(height+h>available)break;
        height+=h;
      }
      panel.style.maxHeight=(height<80?available:height)+'px';
      panel.style.top=above?'auto':r.bottom+6+'px';
      panel.style.bottom=above?window.innerHeight-r.top+6+'px':'auto';
    };
    place();
    if(!editable)(text.current || panel.querySelector<HTMLElement>('[role=listbox]'))?.focus({preventScroll:true});
    const outside=(e:Event)=>{
      if(!trigger.current?.contains(e.target as Node) && !panel.contains(e.target as Node))close();
    };
    const scroll=(e:Event)=>{if(!panel.contains(e.target as Node))place()};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    window.addEventListener('scroll',scroll,true);
    window.addEventListener('resize',place);
    return ()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('focusin',outside);
      window.removeEventListener('scroll',scroll,true);
      window.removeEventListener('resize',place);
    };
  },[open,editable,forceOpen,options.length,search]);
  useLayoutEffect(()=>{
    if(!open || index<0)return;
    const row=document.getElementById(id+'-o'+index);
    const list=row?.parentElement;
    if(row && list){
      if(row.offsetTop<list.scrollTop)list.scrollTop=row.offsetTop;
      if(row.offsetTop+row.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=row.offsetTop+row.offsetHeight-list.clientHeight;
    }
  },[open,index,id,search]);
  useEffect(()=>{if(disabled)close()},[disabled]);
  const onKey=(e:KeyboardEvent)=>{
    const dir=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;
    if(!open){
      if(dir){e.preventDefault();setOpen(true)}
      return;
    }
    if(dir){
      e.preventDefault();
      const next=active===-1 && editable?(dir>0?keys[0]:keys.at(-1)):keys[(keys.indexOf(index)+dir+keys.length)%keys.length];
      setActive(next??-1);
    }else if((e.key==='Home'||e.key==='End') && !(e.target instanceof HTMLInputElement)){
      e.preventDefault();setActive((e.key==='Home'?keys[0]:keys.at(-1))??-1);
    }else if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();close(true);
    }else if(e.key==='Tab'){
      close(true);
    }else if(e.key==='Enter'||(e.key===' ' && !(e.target instanceof HTMLInputElement))){
      e.preventDefault();
      if(editable && active===-1)close(true);else commit(index);
    }else if(!editable && !searchable && e.key.length===1 && !e.ctrlKey && !e.metaKey){
      const next=keys.find(i=>filtered[i].label.toLowerCase().startsWith(e.key.toLowerCase()));
      if(next!==undefined)setActive(next);
    }
  };
  const activeId=index>=0 && (!editable || active!==-1)?id+'-o'+index:undefined;
  const panel=<div ref={popup} className={'bt-menu af-options'+(forceOpen?' af-options--static':'')} onKeyDown={onKey}>
    {searchable && <label className="af-options-query"><Icon name="search" size={17}/>
      <input ref={text} type="text" role="combobox" aria-label={'Find '+label.toLowerCase()} placeholder="Filter choices"
        value={search} autoComplete="off" aria-expanded aria-controls={id+'-list'} aria-activedescendant={activeId}
        onChange={e=>{setSearch(e.target.value);setActive(-1)}}/></label>}
    <ul role="listbox" id={id+'-list'} aria-label={label} tabIndex={-1} aria-activedescendant={activeId}>
      {filtered.map((o,i)=><li role="option" id={id+'-o'+i} key={o.value} aria-selected={o.value===value}
        aria-disabled={o.disabled||undefined} className={'bt-menu__item'+(activeId===id+'-o'+i?' is-active':'')}
        onMouseMove={()=>{if(!o.disabled && active!==i)setActive(i)}} onMouseDown={e=>e.preventDefault()} onClick={()=>commit(i)}>
        <span className="bt-menu__text"><span>{o.label}</span>{o.detail&&<span className="bt-label">{o.detail}</span>}</span>
        {o.value===value && <Icon name="check" size={17}/>}
      </li>)}
      {!filtered.length && <li role="presentation" className="bt-label">{editable?'Use this project code':'No matching choices'}</li>}
    </ul>
  </div>;
  return <div ref={trigger} className={'bt-field bt-select'+(open?' is-open':'')}>
    <label htmlFor={id} className={hideLabel?'bt-visually-hidden':'bt-field__label'} id={id+'-l'}>{label}</label>
    {editable?<div className="bt-field__box af-editable">
      <input id={id} role="combobox" autoComplete="off" required maxLength={32} placeholder="e.g. STAB" value={value}
        aria-expanded={open} aria-controls={open?id+'-list':undefined} aria-autocomplete="list" aria-activedescendant={open?activeId:undefined}
        onKeyDown={onKey} onClick={()=>setOpen(true)}
        onChange={e=>{onChange(e.target.value);setSearch(e.target.value);setActive(-1);setOpen(true)}}/>
      <Icon name="chevron" size={18} className="bt-select__chev" />
    </div>:<button id={id} type="button" className="bt-field__box bt-select__trigger" disabled={disabled}
      aria-haspopup="listbox" aria-expanded={open} aria-labelledby={id+'-l '+id+'-v'} aria-controls={open?id+'-list':undefined}
      onClick={()=>open?close():setOpen(true)} onKeyDown={onKey}>
      <span className="bt-select__value" id={id+'-v'}>{current?.label??'Choose'}</span>
      <Icon name="chevron" size={18} className="bt-select__chev" />
    </button>}
    {hint && <p className="bt-field__msg">{hint}</p>}
    {open && (forceOpen ? panel : createPortal(panel,trigger.current?.closest('dialog')??document.body))}
  </div>;
}

/* ---------- Segmented control: the selected segment slides under stable labels ---------- */

export function Segmented({ label, options, value, onChange }: { label: string; options: Option[]; value: string; onChange: (v: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState({ x: 0, w: 0 });
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    if (!el) return;
    const measure = () => setInd({ x: el.offsetLeft, w: el.offsetWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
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
