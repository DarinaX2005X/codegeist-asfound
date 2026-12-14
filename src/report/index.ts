// Confluence impact report: the deviation service (02.1) calls these two functions.
//
//   const out = buildImpactReport(deviation, assessment, artifacts, reportLab);
//   create the page with out.storageWithoutTrace, upload out.attachments, then update the page to out.storage;
//   when an upload fails the page already is complete (nothing is lost but the picture).
//   at closure: buildClosureVersion(...) with the closed deviation, update the same page (same title, version + 1).
export { buildImpactReport, buildClosureVersion, reportTitle, traceFilenames, forgeMacro, ReportError } from './build';
export { renderTrace } from './trace';
export type {
  ReportArtifact,
  ReportAssessment,
  ReportAttachment,
  ReportDeviation,
  ReportInstrument,
  ReportLab,
  ReportMacroRef,
  ReportMethod,
  ReportOutput,
  ReportPerson,
} from './types';
