<picture>
  <source media="(max-width: 640px)" srcset="docs/readme/header-compact.svg">
  <img width="100%" src="docs/readme/header.svg" alt="Asfound. Which runs need review after a failed calibration?">
</picture>

**Asfound for Jira** helps a laboratory quality team trace a failed calibration to individual runs, sample IDs and owners. Enter the error found before adjustment. See which methods it could affect. A reviewer decides what happens to each flagged run.

[Try locally](#try-locally) · [Follow a reference](#follow-a-reference) · [Connect a site](#connect-a-site) · [Check the calculation](#check-the-calculation)

[![Changing two certificate readings changes the review window and the runs under review](docs/readme/readings.webp)](docs/readme/oven.png)

*Captured in the local app with synthetic records. Select the image to inspect a full-size still.*

## Try locally

From this directory, use Node.js 22 and npm. The preview was exercised on Windows with Node 22.23.5 and npm 10.9.9. Install both dependency trees from their lockfiles. Run the two install commands from the repository root, or use `npm run setup`.

```powershell
npm ci
npm ci --prefix ui
npm run dev
```

Open [127.0.0.1:5397](http://127.0.0.1:5397). The first page asks which runs need review. Use `$env:ASFOUND_PORT='5398'` before starting if the port is occupied. No environment file, credentials or database server are needed. This is a loopback-only preview with an in-memory store, a test identity and simulated Atlassian requests. Restart the process to clear its records.

1. Choose **+1.4 °C** and **Try the sample certificate**. The lab clock follows New York time. Sample dates move with the day the lab is created.
2. HPLC-3 failed its oven check at 40 °C. Open **Why this window?** and **Run ledger**. Run R01 used a method allowing ±1.0 °C. R03 used the same set point but allowed ±2.0 °C. Only R01 enters review at this reading.
3. Edit the **As found** values and compare these outcomes before saving.

| Error at 40 °C | Error at 60 °C | Runs examined | Need review | What changed |
| ---: | ---: | ---: | ---: | --- |
| +1.4 °C | +0.4 °C | 14 | 9 | The last passing weekly check covers 40 °C. |
| +2.2 °C | +0.4 °C | 14 | 11 | Two more runs now exceed the wider method tolerance. |
| +1.4 °C | +1.2 °C | 105 | 20 | The weekly check never tested 60 °C. That point reaches back to the previous full calibration. |

4. Restore **+1.4** and **+0.4**. Select **Review & save** and **Save result**. The server validates the certificate and recomputes the assessment.
5. Select **Review next steps**, then **Review deviation**. Check what will be created before confirming. The sample groups nine affected runs into three Jira issues by owner and project, one Jira Service Management repair request and one Confluence report.
6. In **Deviations**, select an owner, expand the sample list and choose **Retest**, **Accept** or **Discard**. Confirm to save a decision. Acceptance requires a written justification of at least ten characters. Closing requires decisions for every affected run. A booking lock can remain until there is sufficient evidence that the instrument is back within limits.

![A deviation with a method limit, four runs for the selected owner, sample IDs and linked follow-up work](docs/readme/decision.png)

*Local preview. Linked issue and request keys are simulated.*

## Follow a reference

Select **Sample cases → Trace W-010**. A check weight read +0.18 mg. Which later records relied on it? The linked balance BAL-1 and pipette PIP-200 need attention. PIP-10 has an independent subsequent result. PIP-1000 stays within its margin. In the sample, 11 of 39 downstream runs need review.

![Reference weight, balance and three pipettes with separate windows and reasons](docs/readme/chain.png)

The trace follows the recorded references on each check. It uses explicit error bounds and a no-step-change assumption where a later independent result closes a window. Missing links cannot be inferred. A depth limit can leave a branch for manual review. A cleared run passed this screening rule. Only the laboratory can determine whether a result can be relied upon.

## Work with a site lab

- In **My lab → Import records**, use **Fill from template** and **Check rows**. Inspect the preview before importing instruments, then a run log and passing evidence. On sites with Jira Assets, an AQL search can add instrument rows. Check the calibration points, units and limits before committing. Record failures from the instrument page.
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
| [Lab desk](src/rovo) | Rovo interprets the request. Seven tools shared with the MCP module check status and due dates, book an instrument, report a result, show or compare impact, open a deviation and record a decision. Writes require a named lab. The same deterministic services calculate impact. |

```powershell
npm run typecheck
npm test
npm run judge
npm run build
```

The tests cover the domain rules, validation, retry behavior, bookings and action handlers. The judge script walks the sample through recording, deviation handling, a lock, a comparison, closure and a Rovo booking. Its SQL and product boundaries are simulated. Test actual permissions, queue delivery, SQL migrations, Assets, Rovo, issue panels and page rendering on the intended site before relying on them.

This Codegeist 2026 prototype supports investigation. It has no independent approver roles, regulatory validation or electronic signature workflow. Do not use it to authorize release, establish compliance or store sensitive laboratory data.

## Materials

The invented lab and methods come from the [sample generator](src/sample/generate.ts). The application builds on the existing Benchtrace TypeScript engine, Forge services and Asfound UI kit in this repository. The React interface bundles [Archivo](docs/readme/Archivo-LICENSE.txt) through Fontsource under SIL OFL 1.1. The header uses the local outlined wordmark. The [capture script](scripts/readme-media.py) refreshes the first example and reference chain from a fresh local server with Python Playwright, Chromium and FFmpeg with animated WebP support.
