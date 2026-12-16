import { useEffect, useRef, useState } from 'react';
import { call } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import { Button, Field } from '../../kit/components/controls';
import { Icon } from '../../kit/components/Icon';
import { Notice } from '../../kit/components/display';
import { labels, templates, help, type Kind, type FileKind } from './templates';
import './import.css';

type Issue = { file:FileKind; line:number; column:string; message:string };
interface Review {
  previewId:string; created:number; count:number; errorCount:number; errors:Issue[]; warnings:string[];
  instrumentId?:string; timeZone:string;
  preview:{ instrument:string; record:string; detail:string }[];
}

function CsvField({ kind, value, change, disabled }: { kind:FileKind; value:string; change:(value:string)=>void; disabled:boolean }) {
  const [problem,setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const [drag,setDrag] = useState(false);
  const lines = value ? value.trimEnd().split(/\r?\n/).length : 0;
  const [fileName,setFileName] = useState('');
  async function read(file:File) {
    if (file.size > 256 * 1024) { setProblem('Split this file into batches under 256 KB.'); change(''); return; }
    try { change(await file.text()); setFileName(file.name); setProblem(''); }
    catch { setProblem('The file could not be read. Try pasting the rows.'); change(''); }
  }
  return <div className="af-csv-field">
    <div className="af-import__actions">
      <label className="bt-strong" htmlFor={kind}>{labels[kind]} CSV</label>
      <a className="bt-link bt-label" download={'asfound-' + kind + '.csv'} href={'data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF'+templates[kind])}>Download template</a>
    </div>
    <p className="bt-label" id={kind + '-hint'}>{help[kind]}</p>
    <div className={'af-log-editor' + (drag?' af-drag':'')} onDragOver={e=>{e.preventDefault();if(!disabled)setDrag(true);}}
      onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);if(!disabled&&e.dataTransfer.files[0])void read(e.dataTransfer.files[0]);}}>
      <div aria-hidden className="af-lines" ref={gutter}>{Array.from({length:value ? Math.min(value.split(/\r?\n/).length,1002) : 2},(_,i)=><span key={i}>{i+1}</span>)}</div>
      <textarea id={kind} wrap="off" aria-describedby={kind + '-hint'} value={value} spellCheck={false} disabled={disabled} rows={4}
        onScroll={e=>{if(gutter.current)gutter.current.scrollTop=e.currentTarget.scrollTop;}}
        placeholder={templates[kind].split('\n')[0]+'\nPaste records or drop a CSV here'} onChange={e=>{change(e.target.value);setFileName('');setProblem('');}}/>
    </div>
    <div className="af-import__actions">
      <Button icon="upload" disabled={disabled} onClick={()=>picker.current?.click()}>{value ? 'Replace file' : 'Choose CSV file'}</Button>
      {value && <span className="bt-label af-filemeta">{fileName || (lines===1?'Header only':lines+' lines including header')}</span>}
      {value && <Button variant="quiet" disabled={disabled} onClick={()=>{ change('');setFileName(''); setProblem(''); }}>Clear {labels[kind].toLowerCase()}</Button>}
    </div>
    <input hidden ref={picker} type="file" aria-label={'Upload ' + labels[kind] + ' CSV'} accept=".csv,text/csv" disabled={disabled}
      onChange={e=>{ const file = e.target.files?.[0]; if (file) void read(file); e.target.value=''; }} />
    {problem && <p role="alert" className="bt-signal-text">{problem}</p>}
  </div>;
}

function Assets({ select, disabled }: { select:(text:string)=>void; disabled:boolean }) {
  const [aql,setAql] = useState('');
  const [busy,setBusy] = useState(false);
  const [matches,setMatches] = useState<{id:string; name:string}[]>([]);
  const [error,setError] = useState('');
  async function search() {
    setBusy(true); setError(''); setMatches([]);
    const r = await call<{ candidates:{id:string; name:string}[] }>('import.assets',{ labId:'main', aql });
    setBusy(false);
    if (!r.ok) setError(r.error.message);
    else if (!r.data.candidates.length) setError('No matches. Try a different query.');
    else setMatches(r.data.candidates);
  }
  const quote = (s:string) => '"' + s.replace(/"/g,'""') + '"';
  return <details className="af-import__assets">
    <summary className="bt-strong">Find instruments in Jira Assets</summary>
    <p className="bt-label">Search your first workspace. Add a result to the instrument sheet, then fill in the missing specifications.</p>
    <Field label="Assets query (AQL)" placeholder={'objectType = "Instrument"'} value={aql} onChange={e=>{setAql(e.target.value);setMatches([]);}} disabled={busy || disabled} />
    <Button disabled={busy || disabled || !aql.trim()} pending={busy} pendingLabel="Searching" onClick={()=>void search()}>Search Assets</Button>
    {error && <p role="alert">{error}</p>}
    {!!matches.length && <ul>
      {matches.map(m=><li key={m.id} className="af-import__actions">{m.id} / {m.name}
        <Button variant="quiet" disabled={disabled} onClick={()=>{select([quote(m.id),quote(m.name),'','','','other','','',quote(m.id)].join(',')); setMatches(matches.filter(v=>v.id!==m.id));}}>Add row</Button>
      </li>)}
    </ul>}
    {matches.length === 50 && <p>Showing the first 50 matches. Narrow the query for more precise results.</p>}
  </details>;
}

const types = (['instruments','runs','evidence'] as const).map(value=>({ value,label:labels[value] }));

export default function Import() {
  const { labId, setLabId, info, refresh } = useLab();
  const { navigate } = useRouter();
  const [kind,setKind] = useState<Kind>('instruments');
  const [data,setData] = useState({ instruments:'', parameters:'', runs:'', evidence:'' });
  const [review,setReview] = useState<Review>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const resultBox = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLElement>(null);
  useEffect(()=>{
    if (review || error) resultBox.current?.scrollIntoView({block:'nearest'});
  },[review,error]);
  const zone = (info?.lab as {timeZone:string} | undefined)?.timeZone;
  const files:FileKind[] = kind === 'instruments' ? ['instruments','parameters'] : [kind];
  const ready = files.every(k=>!!data[k].trim());
  const commit = !!review?.count && !review.errorCount && !review.created;
  function clear() { setReview(undefined); setError(''); }
  function edit(k:FileKind,text:string) { clear(); setData(old=>({...old,[k]:text})); }
  function choose(v:string) { if (!busy && kind!==v) { clear(); setKind(v as Kind); sheet.current?.scrollIntoView({block:'start'}); } }
  async function run() {
    if (!ready || busy) return;
    setBusy(true); setError('');
    const result = await call<Review>('import.csv',{ labId, kind, csv:data[kind], parametersCsv:kind === 'instruments' ? data.parameters : undefined, commit, previewId:review?.previewId });
    setBusy(false);
    if (!result.ok) { setReview(undefined); setError(result.error.message); return; }
    setReview(result.data);
    if (result.data.created) {
      setData(old=>({...old,[kind]:'',...(kind==='instruments'?{parameters:''}:{})}));
      void refresh();
    }
  }

  if (labId !== 'main') return <section className="bt-empty">
    <h1 className="bt-title">Import lab records</h1>
    <Notice title="Import into your own lab" action={<Button onClick={()=>setLabId('main')}>Switch to site lab</Button>}>
      The sample lab stays separate from your instrument log.
    </Notice>
  </section>;

  return <section className="af-import">
    <header>
      <h1 className="bt-title">Import lab records</h1>
      <p className="bt-quiet">Add instruments and their parameters first. Then bring in the run history and passing results that define the review window.</p>
    </header>
    <div className="af-import__grid">
      <section className="af-import__sheet" ref={sheet}>
        <div className="af-sheets" role="group" aria-label="Record type">{types.map((tab,n)=>
          <button key={tab.value} type="button" onClick={()=>choose(tab.value)} aria-pressed={kind===tab.value} disabled={busy}><Icon name={['bench','calendar','page'][n]} size={17}/>{tab.label}</button>
        )}</div>
        {kind==='instruments' && <Assets disabled={busy} select={row=>{
          const header=templates.instruments.split('\n')[0];
          const withKey=header+',asset_key';
          const current=data.instruments.trim();
          if (current && ![header,withKey].includes(current.split(/\r?\n/)[0])) { setError('Use the instruments template before adding Assets rows.'); return; }
          // Append an empty key to existing records only at CSV record boundaries.
          let base=current || withKey;
          if (current.split(/\r?\n/)[0]===header) {
            let quoted=false;
            base=current.split(/\r?\n/).map(line=>{
              for (const ch of line) if (ch==='"') quoted=!quoted;
              return quoted || !line.trim() ? line : line+',';
            }).join('\n').replace(header+',',withKey);
          }
          edit('instruments',base+'\n'+row);
        }} />}
        {files.map(k=><CsvField key={k} kind={k} value={data[k]} disabled={busy} change={text=>edit(k,text)} />)}
        <div className="af-import__actions">
          {!commit && !review?.created && <Button variant="primary" disabled={!ready || busy} pending={busy} pendingLabel="Checking rows" onClick={()=>void run()}>Check rows</Button>}
          {!files.some(k=>!!data[k]) && !review?.created && <Button variant="quiet" disabled={busy} onClick={()=>{clear();setData(old=>({...old,...Object.fromEntries(files.map(k=>[k,templates[k]]))}));}}>Fill from template</Button>}
          {commit && <Button variant="quiet" disabled={busy} onClick={clear}>Cancel preview</Button>}
          <span className="bt-label">1,000 rows or 256 KB per file</span>
        </div>
      </section>
      <aside className="af-import__sheet" ref={resultBox} aria-live="polite">
        {error && <Notice tone="caution" title="Import needs attention">{error}</Notice>}
        {!review && <>
          <h2 className="bt-heading">Import preview</h2>
          <div className="af-file-status">{files.map(k=><div key={k}><Icon name="page" size={18}/>{labels[k]}<span>{data[k].trim() ? 'Added' : 'Awaiting CSV'}</span></div>)}</div>
          <p>{ready?'Check the rows to preview what will be added.':'Use a UTF-8 file with column headers. Paste rows directly or fill in the example to try the format.'}</p>
          <div className="af-source"><span>Destination</span><strong>{(info?.lab as {name?:string})?.name || 'Site lab'}</strong>
            <span>Time zone</span><strong>{zone || 'Lab local time'}</strong></div>
          {kind==='runs' && <p className="bt-quiet">Use semicolons between samples. Give tolerances in the parameter’s error unit. Use a new method code if the limits change.</p>}
          <p className="bt-label">A preview never writes records. Imports add new rows and leave existing records unchanged.</p>
        </>}
        {review && (review.errorCount ? <>
          <h2 className="bt-heading">{review.errorCount} {review.errorCount===1?'correction':'corrections'} needed</h2>
          <p>Nothing was imported. Correct the rows and check again.</p>
          {review.errorCount>review.errors.length && <p>Showing the first {review.errors.length}.</p>}
          <ul className="af-import__records">{review.errors.map((e,n)=><li key={n}>
            <button type="button" className="af-correction" onClick={()=>{
              const editor=document.getElementById(e.file) as HTMLTextAreaElement | null;
              if (!editor) return;
              const lines=editor.value.split('\n');
              const start=lines.slice(0,e.line-1).reduce((n,line)=>n+line.length+1,0);
              editor.focus();editor.scrollIntoView({block:'center'});
              editor.setSelectionRange(start,start+(lines[e.line-1]?.length||0));
              editor.scrollTop=Math.max(0,(e.line-2)*20);
            }}>{labels[e.file]}, line {e.line}, {e.column}</button><p>{e.message}</p>
          </li>)}</ul>
        </> : <>
          <h2 className="bt-heading">{review.created ? 'Imported into the site lab' : 'Ready to import'}</h2>
          <div className="af-source"><span>{labels[kind]}</span><strong>{review.count} {review.count===1?'record':'records'}</strong><span>Time zone</span><strong>{review.timeZone}</strong></div>
          {review.count>review.preview.length && <p className="bt-label">First {review.preview.length} records</p>}
          <ul className="af-import__records">{review.preview.map((v,n)=><li key={n}>
            <strong className="bt-tag">{v.instrument}</strong> {v.record}<p className="bt-label">{v.detail}</p>
          </li>)}</ul>
          {review.warnings.map(w=><p className="bt-quiet" key={w}>{w}</p>)}
          {commit && <Button variant="primary" disabled={busy} pending={busy} pendingLabel="Importing records" onClick={()=>void run()}>Import {review.count} {review.count===1?'record':'records'}</Button>}
          {!!review.created && <>
            {kind==='instruments' && <Button variant="primary" onClick={()=>choose('runs')}>Import run log</Button>}
            {kind==='runs' && <Button variant="primary" onClick={()=>choose('evidence')}>Import passing results</Button>}
            <Button onClick={()=>navigate('/instrument/'+encodeURIComponent(review.instrumentId!))}>View {review.instrumentId}</Button>
            <Button variant="quiet" onClick={clear}>Start another import</Button>
          </>}
        </>)}
      </aside>
    </div>
  </section>;
}
