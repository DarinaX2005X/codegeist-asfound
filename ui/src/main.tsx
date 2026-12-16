// One bundle for every Custom UI module. The module key decides what mounts:
// jira:globalPage -> the app shell; jira:issueContext -> the owner's runs; Confluence macro -> live deviation status.
import { SITE_PAGE_KEY, ISSUE_PANEL_KEY, STATUS_MACRO_KEY } from '@domain/forge-keys';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './kit/styles/tokens.css';
import './kit/styles/base.css';
import './kit/styles/components.css';
import './kit/styles/object.css';
import './kit/styles/screens.css';
import './app/app.css';
import { App } from './app/App';
import IssueContext from './issue-context';
import Macro from './macro';

import {setInvoke} from './app/api';
if(import.meta.env.DEV && window.self===window.top){
  setInvoke(async (key,payload)=> (await fetch('/__asfound', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,payload})})).json());
}

async function moduleKey(): Promise<string> {
  try {
    const { view } = await import('@forge/bridge');
    await view.theme.enable(); // sets data-color-mode on <html>; tokens.css follows it
    const ctx = await view.getContext();
    return String(ctx.moduleKey ?? '');
  } catch {
    return SITE_PAGE_KEY; // standalone dev page outside Jira
  }
}

moduleKey().then((key) => {
  let root: ReactNode;
  if (key === ISSUE_PANEL_KEY) root = <IssueContext />;
  else if (key === STATUS_MACRO_KEY) root = <Macro />;
  else root = <App />;
  createRoot(document.getElementById('root')!).render(<StrictMode>{root}</StrictMode>);
});
