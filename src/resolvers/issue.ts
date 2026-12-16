// Resolvers of the 'issue' area (02.1.3): the Asfound panel in an owner's Jira issue.
//   issue.context { } (issue key from the Forge context) → { labId, kind, ownerId, projectKey, deviation (fields + view), runs: this owner's runs }
// The lab comes from the issue's `benchtrace` property; later calls from the panel pass that labId.
import type { Definitions } from './index';
import { getStore } from '../store';
import { issueContext } from '../services/deviation/view';

export const definitions: Definitions = {
  'issue.context': async ({ payload, context, accountId }) => issueContext(await getStore(), context, payload, { as: 'user', accountId, context }),
};
