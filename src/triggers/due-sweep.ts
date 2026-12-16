// A reminder is scoped to one due date, independently of any deviation. Reuse the artifact
// lease to serialize concurrent dispatches. After an uncertain POST we only verify, never resend.
import type { DueKind, Instrument, Lab, LabSettings } from '../domain/types';
import { getStore, type Store } from '../store';
import { getAtlassian, type AtlassianClient } from '../adapters/atlassian/client';
import { adfDoc, adfPara, adfText, type StepResult } from '../adapters/atlassian/jira';
import { createRequest, readBackRequest } from '../adapters/atlassian/jsm';
import { stableId } from '../services/evidence/util';
import { artifactRow } from '../services/deviation/open';
import { daysBetween, labDate } from '../services/lab/tz';

export interface Due {
  instrumentId: string;
  dueKind: DueKind;
  dueDate: string;
  daysLeft: number;
}

function dates(lab: Lab, instruments: Instrument[], now: Date, horizon: number): Due[] {
  const today = labDate(now.getTime(), lab.timeZone);
  const items: Due[] = [];
  for (const i of instruments) {
    if (i.status === 'retired') continue;
    for (const dueKind of ['calibration', 'maintenance'] as const) {
      const dueDate = dueKind === 'calibration' ? i.calibrationDue : i.maintenanceDue;
      if (!dueDate) continue;
      const daysLeft = daysBetween(today, dueDate);
      if (daysLeft <= horizon) items.push({ instrumentId: i.id, dueKind, dueDate, daysLeft });
    }
  }
  return items.sort((a, b) => a.daysLeft - b.daysLeft || a.instrumentId.localeCompare(b.instrumentId));
}

function reminderRow(item: Due, now: Date) {
  // Grouping key for the lease only. Never attach a deviation property to a reminder issue.
  const group = stableId('due', item.instrumentId, item.dueKind, item.dueDate);
  return artifactRow('main', group, 'reminder', now.toISOString());
}

export async function dueList(store: Store, lab: Lab, instruments: Instrument[], now: Date, horizon: number) {
  const list = dates(lab, instruments, now, horizon);
  const due = [];
  for (let n = 0; n < list.length; n += 8) {
    due.push(...await Promise.all(list.slice(n, n + 8).map(async item => {
      const a = lab.id === 'main' ? await store.getArtifact('main', reminderRow(item, now).id) : null;
      return { ...item, reminder: a ? { status: a.status, key: a.externalKey, url: a.url, error: a.errorMessage } : null };
    })));
  }
  return due;
}

async function createReminder(client: AtlassianClient, settings: LabSettings, due: Due): Promise<StepResult> {
  const summary = `${due.instrumentId} • ${due.dueKind} due ${due.dueDate}`;
  const description = `Please schedule ${due.dueKind} for ${due.instrumentId}. The recorded due date in Asfound is ${due.dueDate}.`;
  const { serviceDeskId, requestTypeId, jiraProjectId, issueTypeId } = settings;
  if (serviceDeskId && requestTypeId) {
    return createRequest(client, 'app', { serviceDeskId, requestTypeId }, summary, description);
  }
  if (!jiraProjectId || !issueTypeId) return { ok: false, retry: false, code: 'no_destination', message: 'Choose a destination in Settings.' };
  const created = await client.request<{ key?: string; id?: string; self?: string }>({
    product: 'jira', as: 'app', method: 'POST', path: '/rest/api/3/issue',
    body: { fields: { project: { id: jiraProjectId }, issuetype: { id: issueTypeId },
      summary, description: adfDoc(adfPara(adfText(description))), labels: ['asfound-reminder'] } },
  });
  if (created.status >= 300 || !created.json?.key) {
    return { ok: false, retry: false, code: 'jira_rejected', message: 'Check the Jira project and issue type in Settings.' };
  }
  const { key, id, self } = created.json;
  return { ok: true, key, id: id ?? '', url: self ? self.split('/rest/')[0] + '/browse/' + key : '' };
}

export async function sweep(store: Store, client: AtlassianClient, now = new Date()) {
  const lab = await store.getLab('main');
  if (lab?.settings.reminderEnabled !== true || lab.isSample) return;
  const start = Date.now();
  for (const item of dates(lab, await store.listInstruments('main'), now, lab.settings.reminderLeadDays)) {
    if (Date.now() - start > 235_000) break;
    const row = reminderRow(item, now);
    const existing = await store.getArtifact('main', row.id);
    if (existing?.status === 'created' || existing?.status === 'failed') continue;
    if (!existing) {
      await store.insertReminderIfAbsent({ labId: 'main', ...item, artifactId: row.id });
      await store.insertArtifacts([row]);
    }
    const iso = now.toISOString();
    const current = await store.claimNextArtifact('main', row.deviationId!, iso, new Date(now.getTime() + 360_000).toISOString());
    if (!current) continue;
    try {
      let key = current.externalKey;
      const isDesk = key ? current.errorCode === 'verify_jsm' : !!(lab.settings.serviceDeskId && lab.settings.requestTypeId);
      if (!key && current.attempts === 1) {
        const created = await createReminder(client, lab.settings, item);
        if (!created.ok) throw new Error('Creation not confirmed');
        key = created.key;
        // Store the returned key before the read-back. Losing the read-back does not justify a second POST.
        await store.finishArtifact('main', row.id, { status: 'pending', externalId: created.id, externalKey: key,
          url: created.url, errorCode: isDesk ? 'verify_jsm' : 'verify_jira', errorMessage: 'Waiting for read-back.' }, iso);
        if (!await store.claimNextArtifact('main', row.deviationId!, iso, new Date(now.getTime() + 360_000).toISOString())) continue;
      }
      if (!key) throw new Error('Creation interrupted');
      const verified = isDesk
        ? (await readBackRequest(client, 'app', key)).ok
        : (await client.request<{ key: string }>({ product: 'jira', as: 'app', method: 'GET',
          path: '/rest/api/3/issue/' + encodeURIComponent(key) + '?fields=summary' })).json?.key === key;
      if (verified) await store.finishArtifact('main', row.id, { status: 'created', errorCode: null, errorMessage: null }, iso);
      else throw new Error('Read-back not confirmed');
    } catch {
      const saved = await store.getArtifact('main', row.id);
      if (saved?.status === 'created') continue;
      const retryRead = !!saved?.externalKey && saved.attempts < 5;
      await store.finishArtifact('main', row.id, {
        status: retryRead ? 'pending' : 'failed', errorCode: saved?.errorCode || 'check_destination',
        errorMessage: retryRead ? 'Waiting for read-back.' : 'Reminder unconfirmed. Check the destination before raising a request manually.',
      }, iso);
    }
  }
}

export async function dueSweep(): Promise<void> {
  await sweep(await getStore(), getAtlassian());
}
