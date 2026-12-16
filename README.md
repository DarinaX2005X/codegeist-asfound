<p>
<picture>
  <source media="(max-width: 640px)" srcset="docs/readme/header-compact.svg">
  <img width="100%" src="docs/readme/header.svg" alt="Asfound. Which runs need review after a failed calibration?">
</picture>
</p>

**Asfound for Jira** traces a failed calibration back to the last passing check. It compares each run’s method tolerance with the measured error and sends affected runs to their reviewers.

[Quick start](#compare-two-readings) · [Demo 77 s](docs/demo.mp4) · [Gallery](docs/gallery) · [Forge](docs/guide.md#connect-a-site)

## Compare two readings

Use Node.js 22 and npm from the repository root. The local sample needs no Atlassian credentials.

```sh
npm run setup
npm run dev
```

Open [the sample lab](http://127.0.0.1:5397/) or **Jira → Apps → Asfound**. On the HPLC-3 sample, change the oven error at **40 °C**. Leave the **60 °C** reading at **+0.4 °C**.

| Error at 40 °C | Runs needing review | Why |
| --- | --- | --- |
| +1.4 °C | 9 of 14 | R03 and R10 are within their ±2.0 °C method limit. |
| +2.2 °C | 11 of 14 | Both runs now exceed that limit. |

Choose **Review sample runs → Evidence** to find the last passing check. Restore +1.4 °C at 40 °C, then set the 60 °C error to +1.2 °C. The weekly check skipped this point, so the review reaches back to the last full calibration. [Follow the full case through a retest](docs/guide.md#try-locally).

[![Check method limits, investigate the second point and find a retest slot](docs/readme/readings.webp)](docs/readme/oven.png)

*In this synthetic example, R03 and R10 allow ±2.0 °C. Select the image for the full certificate view.*

## Trace a review decision

| Question | Implementation | Check |
| --- | --- | --- |
| Which runs cross the limit? | [Impact calculation](src/domain/impact.ts) and [reference chain](src/domain/chain.ts) | [HPLC-3 inputs](tests/domain/fixtures/hplc3.ts) and [impact tests](tests/domain/impact.test.ts) |
| What happens when a reviewer confirms? | [Server assessment](src/services/evidence/assess.ts) and [deviation workflow](src/services/deviation/advance.ts) | [End-to-end sample](scripts/judge-path.ts) |
| How does the report stay linked? | [Confluence adapter](src/adapters/atlassian/confluence.ts) and [status macro](ui/src/macro/index.tsx) | [Report tests](tests/report/report.test.ts) |

Run `npm run typecheck`, `npm test` and `npm run judge` from the repository root. The judge script tests the workflow using simulated Atlassian services and an in-memory store.

## Connect Jira

The local preview resets when its server restarts. On a connected site, **opening a sample deviation can create real Jira issues, a service request and a Confluence report**. Use a dedicated test site with synthetic records. Check [destinations and permissions](docs/guide.md#connect-a-site) first.

This prototype helps QA investigate. A reviewer decides what happens to each run. It has no regulatory validation or electronic signature workflow.

Built on [Atlassian Forge](manifest.yml) for Codegeist 2026 · [Setup and verification](docs/guide.md) · [Integration checks](docs/guide.md#integration-checks) · [Data handling and support](https://github.com/DarinaX2005X/forge-app-support/blob/main/Asfound.md)
