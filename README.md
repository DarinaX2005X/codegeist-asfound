<picture>
  <source media="(max-width: 640px)" srcset="docs/readme/header-compact.svg">
  <img width="100%" src="docs/readme/header.svg" alt="Asfound. Which runs need review after a failed calibration?">
</picture>

**Asfound for Jira** shows which runs a failed calibration may have affected. It compares the error with the tolerance of each run’s method and sends the work to its owner after confirmation. QA decides whether the results can be used.

[![Check method limits, investigate the second point and find a retest slot](docs/readme/readings.webp)](docs/readme/oven.png)

*In this synthetic example, R03 and R10 allow ±2.0 °C. Select the image for the full certificate view.*

[Follow a failed calibration through retest](docs/demo.mp4) · 77 s · [Devpost gallery](docs/gallery)

In the sample lab on a Forge development installation, we saved +1.4 °C for HPLC-3 at 40 °C. An authenticated external client used `show-impact_development` with +2.2 °C to identify R03 and R10. All three externally listed tools were read-only. No external issues were created in this test.

### Production walkthrough

Turn the dial to compare a different error against every method limit. Choose **Find retest slot** after a retest decision to look for a compatible instrument over the next seven days. Check the proposed booking before confirming. In a live Rovo chat, **Lab desk** identified R03 and R10 as the two additional runs at +2.2 °C.

Install on a Jira Cloud test site with a site administrator. Connect Confluence on the same site if needed. Use synthetic data for evaluation. [Data handling and support](https://github.com/DarinaX2005X/forge-app-support/blob/main/Asfound.md)

## Try locally

Use Node.js 22 and npm in the repository root.

```powershell
npm run setup
npm run dev
```

Open [127.0.0.1:5397](http://127.0.0.1:5397). For another port, set `$env:ASFOUND_PORT='5398'` before starting. The local preview keeps records in memory and simulates Atlassian requests. Restart it to clear those records.

1. Change the HPLC-3 oven error to **+2.2 °C**. Select **R03** to see why the run now needs review.
2. Choose **Review sample runs**. Open **Evidence** for the last passing check or **Run ledger** for owners, samples and reasons.
3. Compare the **As found** values before saving.

| Error at 40 °C | Error at 60 °C | Runs examined | Need review | What changed |
| ---: | ---: | ---: | ---: | --- |
| +1.4 °C | +0.4 °C | 14 | 9 | The last passing weekly check covers 40 °C. |
| +2.2 °C | +0.4 °C | 14 | 11 | Two more runs now exceed the wider method tolerance. |
| +1.4 °C | +1.2 °C | 105 | 20 | The weekly check never tested 60 °C. That point reaches back to the previous full calibration. |

4. Restore **+1.4** and **+0.4**, then **Save result**. The server recomputes the assessment.
5. Select **Review deviation**. Confirm to lock HPLC-3 and create three owner issues, a Jira Service Management repair request and a Confluence report.
6. Select an owner and **Decide** on a run. Choose **Retest**, **Accept** or **Discard**, then confirm. Acceptance requires a written justification of at least ten characters. Closing the deviation requires decisions on every affected run. A booking lock can remain until a passing result is recorded.

![Priya’s four runs and the decision for R01 in the local preview](docs/readme/decision.png)

## Follow a reference

Open **Sample cases** and choose **Trace a failed weight**. An error of +0.18 mg on W-010 puts 11 of 39 downstream runs under review. Choose **Reference chain** to see why the balance and each pipette have different outcomes.

![Five runs on BAL-1 and six on PIP-200 need review](docs/readme/chain.png)

The trace uses recorded links and error bounds. A later independent result can close a window under a no-step-change assumption. Missing links cannot be inferred. Branches beyond the depth limit need manual review. Cleared means the run passed this screening rule.

## Work with a site lab

- In your site lab, under **Import records**, use **Fill from template** and **Check rows**. Inspect the preview before importing instruments, then a run log and passing evidence. On sites with Jira Assets, an AQL search can add instrument rows. Check the calibration points, units and limits before committing. Record failures from the instrument page.
- Under **Bookings**, choose a start and a duration of 1, 2, 4 or 8 hours. Instruments are sorted by their first available slot. A selected slot fills the booking form. Check the 24-hour and week views for conflicts, locks and displaced reservations.
- From an instrument, choose **Publish audit record** to create or refresh its Confluence page. The history can include sample identifiers, owners and decisions. Check the space readership before publication. From a linked Jira issue, **Runs to decide** shows that owner's work.
- Where Rovo is enabled, use **Ask Lab desk**. After recording the first HPLC-3 result, ask *“In the sample lab, which runs would enter review if the HPLC-3 column oven error at 40 °C were +2.2 °C? Compare only.”* The comparison returns the additional run IDs without editing the measured value.

## Connect a site

Use a dedicated Atlassian Cloud test site with trusted users and synthetic records. The app shares lab data across the installation. The sample and site lab have separate records and share integration destinations. **Opening a sample deviation on a connected site can create real Jira issues, service requests and Confluence pages.** Resetting the shared sample under **Settings** removes its app records for everyone and leaves those external records in place.

The [manifest](manifest.yml) targets Forge Node.js 24. Jira is required. Connect Confluence and provide a service project for the complete workflow. The Forge CLI used for development was 16.1.0. Use an authenticated account with permission to deploy the app and install it on the test site. For an independent checkout, run `forge register` in your own copy to assign a new app ID. Keep the existing ID when working as a contributor to the registered app.

```powershell
npm ci
npm ci --prefix ui
npm run build
forge lint
forge deploy -e development
forge install -e development
forge install list
```

Choose your test site and Jira during installation and connect Confluence on the same site. Confirm both products appear for the development installation. The Forge installation event queues the SQL migrations. Schema initialization also runs on first use with a scheduled retry. Open **Jira → Apps → Asfound** and check the example before importing any data.

In **Settings**, select a Jira project and issue type, a service desk and request type, and a Confluence space. Save settings. **Set up Asfound on this site** can create missing destinations with administrative permissions. Use that option only where those new resources are intended. The manifest requests project and configuration management for setup, user and issue access, service request access, Assets reads and Confluence space and content access. Review all scopes and restrict site access before installation.

If a step fails, inspect the linked work and the destination permissions. Retry from the existing deviation. The app tracks each external operation separately and checks for prior results before repeating uncertain writes. Check `forge logs -e development` for invocation errors.

## Check the calculation

| Path | Responsibility |
| --- | --- |
| [Calibration evidence](src/domain/impact.ts) | Find the last passing evidence for each failed point. Match each run to its method requirements. When a set point is missing, use the conservative applicable error. |
| [Reference chain](src/domain/chain.ts) | Traverse dependent checks, apply bounded errors and account for independent later evidence. |
| [Server assessment](src/services/evidence/assess.ts) | Recompute with stored data. Hash inputs, including downstream evidence and runs, so a stale assessment can be detected before a deviation opens. |
| [Deviation work](src/services/deviation) | Save the affected run snapshot, lock instruments, track each delivery and version-check decisions. |
| [SQL store](src/store/sql-store.ts) | Persist lab-scoped data, evidence, assessments, decisions, linked work and reminder records in Forge SQL. |
| [Lab desk](src/rovo) | Rovo interprets the request. Seven Rovo actions check status and due dates, book an instrument, report a result, show or compare impact, open a deviation and record a decision. Writes require a named lab. The external MCP server exposes only three read-only tools, `instrument-status`, `whats-due` and `show-impact`. Both paths use the same impact calculation. |

```powershell
npm run typecheck
npm test
npm run judge
npm run build
```

The tests cover the domain rules, validation, retry behavior, bookings and action handlers. The judge script walks the sample through recording, deviation handling, a lock, a comparison, closure and a Rovo booking. Its SQL and product boundaries are simulated. Test actual permissions, queue delivery, SQL migrations, Assets, Rovo, issue panels and page rendering on the intended site before relying on them.

This Codegeist 2026 prototype supports investigation. It has no independent approver roles, regulatory validation or electronic signature workflow. Do not use it to authorize release, establish compliance or store sensitive laboratory data.

## Materials

The invented lab and methods come from the [sample generator](src/sample/generate.ts). The application builds on the existing Benchtrace TypeScript engine, Forge services and Asfound UI kit in this repository. The React interface bundles [Archivo](docs/readme/Archivo-LICENSE.txt) through Fontsource under SIL OFL 1.1. The header uses the local outlined wordmark. The [capture script](scripts/readme-media.py) records the calibration exercise, certificate, deviation and reference chain from a fresh local server with Python Playwright, Chromium and FFmpeg with animated WebP support.
