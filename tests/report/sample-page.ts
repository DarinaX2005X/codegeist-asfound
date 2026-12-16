// Dev-only: builds the SAMPLE-LAB report (open and closed versions) and writes JSON for a manual page check.
//   npx tsx tests/report/sample-page.ts <out.json> [macroExtensionId]
// Not a test: the owner-issue keys are stand-ins that exist on the demo site.
import { writeFileSync } from 'node:fs';
import { assessImpact } from '../../src/domain/impact';
import { buildClosureVersion, buildImpactReport, type ReportArtifact, type ReportLab } from '../../src/report';
import { at, bookings, evidence, input, instrument, methods, visit } from '../domain/fixtures/hplc3';

const people = [{ id: 'priya', name: 'Priya Raman' }, { id: 'daniel', name: 'Daniel Reyes' }, { id: 'lukas', name: 'Lukas Hoffmann' }, { id: 'maya', name: 'Maya Okafor' }, { id: 'aiko', name: 'Aiko Tanaka' }];
const both = process.argv[3] === 'both';
const trig = both ? visit(1.4, 1.2) : visit(1.4);
const a = assessImpact(input({ trigger: trig }));
const lab: ReportLab = {
  id: 'sample', name: 'Northgate Biologics', timeZone: 'America/New_York', isSample: true,
  instrument: { id: 'HPLC-3', name: 'HPLC-3', model: 'Agilent 1260 Infinity II LC', serial: 'DEAAB00123', location: 'Analytical lab 2', parameters: instrument.parameters, checks: [{ code: 'OVEN-WK', name: 'Weekly oven check' }, { code: 'SST', name: 'System suitability' }] },
  people, methods: methods.map((m) => ({ id: m.id, name: m.name, requirements: m.requirements })), evidence: [...evidence, trig], bookings, accounts: { acc1: 'Darina' },
  macro: process.argv[4] ? { extensionId: process.argv[4] } : undefined,
};
const keys: Record<string, string> = { 'priya/STAB': 'BTP-1', 'daniel/REL': 'BTP-2', 'lukas/TT': 'BTP-3', 'aiko/PD': 'BTP-3' };
const artifacts: ReportArtifact[] = [
  ...a.byOwnerProject.filter((g) => g.affected.length).map((g) => ({ kind: 'owner_issue' as const, ownerId: g.ownerId, projectKey: g.projectKey, status: 'created' as const, externalKey: keys[`${g.ownerId}/${g.projectKey}`] ?? 'BTP-1', url: null, errorMessage: null })),
  { kind: 'jsm_request', ownerId: null, projectKey: null, status: 'created', externalKey: 'BTP-4', url: null, errorMessage: null },
];
const runs = (disp: boolean) => a.runs.map((r, i) => ({ bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey, disposition: disp && r.verdict === 'affected' ? (i % 3 === 0 ? ('accept' as const) : i % 3 === 1 ? ('retest' as const) : ('discard' as const)) : null, justification: disp && i % 3 === 0 ? 'Method tolerance and the error at this set point were reviewed by QA.' : '', decidedBy: disp && r.verdict === 'affected' ? 'acc1' : null, decidedAt: disp ? at(2, '10:00') : null, rowVersion: 1 }));
const open = buildImpactReport({ id: 'dev-sample', number: 'DEV-002', instrumentId: 'HPLC-3', status: 'open', openedBy: 'acc1', openedAt: at(0, '09:00'), closedAt: null, closedBy: null, runs: runs(false) }, a, artifacts, lab);
const closed = buildClosureVersion({ id: 'dev-sample', number: 'DEV-002', instrumentId: 'HPLC-3', status: 'closed', openedBy: 'acc1', openedAt: at(0, '09:00'), closedAt: at(3, '15:00'), closedBy: 'acc1', runs: runs(true) }, a, artifacts, lab);
writeFileSync(process.argv[2], JSON.stringify({ title: open.title, open: open.storage, openNoTrace: open.storageWithoutTrace, closed: closed.storage, svgs: open.attachments }));
console.log(open.title, open.storage.length, closed.storage.length, open.attachments.map((x) => `${x.filename} ${x.data.length}`).join());
