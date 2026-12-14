// One bundle for every Custom UI module. The module key decides what mounts:
// jira:globalPage -> the app shell; jira:issueContext -> the owner's runs; Confluence macro -> live deviation status.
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

async function moduleKey(): Promise<string> {
  try {
    const { view } = await import('@forge/bridge');
    await view.theme.enable(); // sets data-color-mode on <html>; tokens.css follows it
    const ctx = await view.getContext();
    return String(ctx.moduleKey ?? '');
  } catch {
    return 'benchtrace'; // standalone dev page outside Jira
  }
}

moduleKey().then((key) => {
  let root: ReactNode;
  if (key === 'benchtrace-runs') root = <IssueContext />;
  else if (key === 'benchtrace-deviation-status') root = <Macro />;
  else root = <App />;
  createRoot(document.getElementById('root')!).render(<StrictMode>{root}</StrictMode>);
});
