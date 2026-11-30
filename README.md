<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="demo/public/relay-logo.svg" />
  <img src="docs/media/relay-logo.gif" width="192" height="165" alt="Relay" />
</picture>

# Event-driven media ingestion

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![AWS SAM](https://img.shields.io/badge/AWS_SAM-232F3E?style=for-the-badge)](https://aws.amazon.com/serverless/sam/)
[![React](https://img.shields.io/badge/React-222A25?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-222A25?style=for-the-badge&logo=vite&logoColor=BCA3FF)](https://vite.dev/)

[![CI](https://github.com/OguzGurv2/Relay/actions/workflows/ci.yml/badge.svg)](https://github.com/OguzGurv2/Relay/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-0.1.0-a63926?style=flat-square)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-a63926?style=flat-square)](LICENSE)

</div>

---

## What's New? · Guided dashboard

Follow events through the pipeline as you enqueue, retry, and replay them. The five-step walkthrough uses the same dashboard controls in a practice session and returns you to your saved queue when you finish.

Relay is a TypeScript media-ingestion pipeline for synthetic image, audio, and video metadata. It includes three AWS Lambda handlers, a local queue harness, and a static dashboard that simulates the workflow in the browser.

---

## Table of Contents

- [Demo](#demo)
  - [Desktop tutorial](#desktop-tutorial)
  - [Browser walkthrough](#browser-walkthrough)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Making It Your Own](#making-it-your-own)
- [Versioning](#versioning)
- [Deploying to Vercel](#deploying-to-vercel)
- [Project Structure](#project-structure)
- [Architecture Notes](#architecture-notes)
- [Customising the Theme](#customising-the-theme)
- [Development phases](#development-phases)
- [Changelog](#changelog)
- [Roadmap](#roadmap)
- [License](#license)

---

## Demo

[Open the live dashboard](https://relay.oguzgur.com/) · [Watch the desktop tutorial](#desktop-tutorial)

<table>
  <tr>
    <td align="center"><b>Desktop</b></td>
    <td align="center"><b>Mobile</b></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/media/relay-desktop.png" width="760" alt="Desktop Relay dashboard showing the pipeline, queue, and asset history" /></td>
    <td valign="top"><img src="docs/media/relay-mobile.png" width="240" alt="Mobile Relay dashboard with the walkthrough entry and vertical pipeline" /></td>
  </tr>
</table>

### Desktop tutorial

Watch the 32-second walkthrough with on-screen captions.

https://github.com/user-attachments/assets/bcbd73f3-7461-4431-842e-f420c43b5309

[Open the MP4](https://relay.oguzgur.com/relay-walkthrough.mp4)

### Browser walkthrough

1. Select **Start walkthrough**, choose a media type, and click **Enqueue event**.
2. Click **Step queue** to deliver the event. Inspect the **Ready** status and asset history.
3. Choose **Retry exhaustion** in **Scenario** and enqueue a second event.
4. Step each delivery. The simulated clock advances to the next attempt. After the third failure, look for the event in **Dead letters**.
5. Select **Replay event** and step the queue again. Check that the original event ID shows **Ready** and retains the failed attempts. Select **Continue exploring** to return to your workspace.

The walkthrough runs in a separate practice session. Your regular workspace keeps its queue and history in browser storage. To explore on your own, open **Dead letters**, select `tape-transfer.wav`, and replay the seeded failure.

Queue depth, delivery counts, and time are simulated. With reduced motion enabled, the route highlights and event history still show each outcome.

---

## Features

| Feature | Description |
| --- | --- |
| **Media ingestion** | Parse S3 object-created notifications from an SQS batch and normalise image, audio, and video metadata. |
| **Idempotency and ordering** | Stable event IDs and a conditional DynamoDB transaction preserve the latest asset state across duplicates and delayed deliveries. |
| **Partial batch retries** | Return only failed SQS message IDs. Malformed notifications are audited and acknowledged. |
| **Dead-letter inspection and replay** | Classify failed events in a Lambda handler and replay inspected messages in the local harness with the original event identity. |
| **Asset API** | Read individual assets, paginate by type and status, and inspect processing history. |
| **Browser dashboard** | Submit synthetic events, trace animated deliveries through the topology, and inspect metrics and event history. |
| **Guided practice** | Enqueue, retry, and replay a synthetic event in five steps. Your regular workspace is restored on exit. |
| **Verification** | Run unit and handler integration tests, exercise the browser walkthrough, check the SAM template, and build the Lambda bundles and static demo in CI. |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Language and runtime | TypeScript, Node.js 22 |
| Target AWS services | S3, SQS, Lambda, DynamoDB, API Gateway |
| Infrastructure and local invocation | AWS SAM, Docker |
| Dashboard | React, Vite, Tailwind CSS |
| Tests and CI | Vitest, ESLint, GitHub Actions, GitLab CI example |
| Static hosting | Vercel |

---

## Getting Started

### Prerequisites

- Node.js 22.12 or later in the Node 22 series and npm 10 or later.
- [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) and a running Docker engine for Lambda container checks.

### Install and run locally

~~~sh
git clone https://github.com/OguzGurv2/Relay.git
cd Relay
npm ci
npm run demo:dev
~~~

Open the local URL printed by Vite. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

### Local engineering mode

~~~sh
npm run local:run
npm run sam:validate
npm run sam:build
sam local invoke MediaProcessorFunction --event tests/fixtures/processor.json --env-vars tests/fixtures/local-env.json --region us-east-1
sam local invoke AssetApiFunction --event tests/fixtures/api.json --env-vars tests/fixtures/local-env.json --region us-east-1
sam local invoke FailedEventFunction --event tests/fixtures/failed.json --env-vars tests/fixtures/local-env.json --region us-east-1
~~~

The CLI harness shares an in-memory repository across queue and read operations. The standalone SAM invocations each start with a fresh repository. Docker may download the Lambda runtime image on first use. Both modes run without an AWS account.

### Build and verify

~~~sh
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run build:lambda
npm run demo:build
npm run demo:preview
~~~

Handler integration tests use AWS-shaped fixtures and the local repository. The browser tests build and serve the static dashboard, then exercise the guided replay, keyboard focus, and a narrow reduced-motion layout. Install Chromium once, then run the browser suite.

~~~sh
npx playwright install chromium
npm run test:browser
~~~

GitHub Actions and GitLab run these checks, validate the SAM template, and build the Lambda packages. Failed browser runs retain their traces.

---

## Making It Your Own

Start by selecting a scenario in the dashboard. **Duplicate delivery** resends a completed event. **Transient failure** schedules retries before recovery. **Retry exhaustion** moves the event to the dead-letter queue. **Malformed notification** shows a terminal validation error.

| To change | Edit |
| --- | --- |
| Seeded assets, retry delays, and browser delivery rules | `demo/src/simulation.ts` |
| Repeatable AWS-shaped local events | `tests/fixtures/` |
| AWS queue delivery limits and target resources | `template.yaml` |

---

## Versioning

The release version is set in [package.json](package.json). Review the [Changelog](#changelog) for visible behavior changes.

---

## Deploying to Vercel

1. Import `OguzGurv2/Relay` or your fork from GitHub.
2. Use the repository root. [vercel.json](vercel.json) sets the Vite preset, `npm ci`, the `npm run demo:build` build command, and the `demo/dist` output directory.
3. Select Node.js `22.x` and deploy. The static site runs with bundled assets and browser storage.
4. To use a custom domain, add the subdomain to the Relay project and enter the project-specific DNS record shown by Vercel at your DNS provider. [Vercel custom domain guide](https://vercel.com/docs/domains/set-up-custom-domain)

---

## Project Structure

~~~
demo/
  public/        SVG wordmark, favicon, and desktop tutorial video
  src/           Dashboard UI and browser simulator
docs/
  media/         Dashboard screenshots
  architecture.md
src/
  handlers/      Processor, asset API, and failed-event Lambda handlers
  local/         Queue harness and replay
  repositories/ DynamoDB and in-memory persistence
tests/           AWS event fixtures, unit tests, and handler integration tests
template.yaml    AWS SAM target architecture
vercel.json      Static dashboard build configuration
~~~

---

## Architecture Notes

### Target AWS deployment

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/relay-event-route.svg" />
  <img src="docs/media/relay-event-route.gif" width="720" alt="An S3 object-created event moves through SQS and Lambda before metadata is stored in DynamoDB." />
</picture>

~~~mermaid
flowchart LR
  S3["S3 · private media bucket"] -->|"ObjectCreated"| Q["SQS · processing queue"]
  Q -->|"SQS batch"| P["Lambda · processor"]
  P -->|"conditional transaction"| D["DynamoDB · metadata and history"]
  Q -->|"redrive after repeated failures"| DLQ["SQS · dead-letter queue"]
  DLQ -.->|"explicit inspection"| F["Lambda · failed-event inspector"]
  F -->|"failure record"| D
  A["API Gateway · HTTP API"] --> R["Lambda · asset API"]
  R -->|"asset and history reads"| D
~~~

The private S3 bucket publishes object-created notifications. The processor reads asset state and the event ledger together, compares the S3 sequencer for the object key, and commits metadata and history using a conditional revision check. S3 and SQS can deliver duplicates. Stable IDs let the processor detect previously completed events.

AWS SQS redrives messages after five unsuccessful receives. The local harness uses three receives and supports controlled replay. Application-level retries address revision conflicts during an invocation. SQS handles later delivery after visibility expires. Structured logs include the event and delivery identifiers.

### Asset API

| Route | Result |
| --- | --- |
| `GET /assets` | Asset page. Accepts `mediaType`, `status`, `limit`, and `cursor`. |
| `GET /assets/{assetId}` | Current metadata and status as `{ asset }`. |
| `GET /assets/{assetId}/history` | History page. Accepts `limit` and `cursor`. |

Pages return `{ items, nextCursor }`. Errors return `{ error: { code, message }, requestId }`. A bounded table scan may return a short or empty filtered page with a continuation cursor.

### Local simulation

The browser and CLI use synthetic events and predictable delivery behavior. An AWS deployment would exercise service-managed visibility, concurrency, IAM, and DynamoDB behavior. The [architecture decisions and interview notes](docs/architecture.md) cover these boundaries and the trade-offs behind the design.

---

## Customising the Theme

Dashboard colours and layout live in `demo/src/styles.css`. The [wordmark](demo/public/relay-wordmark.svg) and [symbol-only favicon](demo/public/relay-icon.svg) use the same SVG artwork. The README includes animated GIFs with still images for reduced-motion settings.

---

## Development phases

| Phase | Milestone |
| --- | --- |
| 1. Setup and contracts | Package tooling, domain types, S3 event parsing, and deterministic event identity. |
| 2. Static dashboard | Browser-based ingestion, queue stepping, and asset history. |
| 3. Scenario exploration | Duplicate delivery, malformed messages, and transient failures. |
| 4. Reliability | Bounded retries, dead-letter inspection, and replay with the original event ID. |
| 5. Local backend | In-memory queue harness, Lambda handlers, DynamoDB repository, and SAM template. |
| 6. Quality and documentation | Guided walkthrough, browser tests, CI, Vercel configuration, and tutorial. |
| 7. Refinement | Branding, responsive and reduced-motion presentation, and saved-workspace recovery. |

The [history before reorganisation](https://github.com/OguzGurv2/Relay/tree/relay-before-seven-phases) is available as a recovery tag.

---

## Changelog

<details>
<summary><b>Dashboard refresh</b> · Guided practice and event motion</summary>

- Updated the typography-led SVG logo and dashboard design.
- Added event-driven motion and a five-step browser walkthrough.
- Recorded a captioned desktop tutorial and refreshed the desktop and mobile screenshots.

</details>

<details>
<summary><b>v0.1.0</b> · Initial implementation</summary>

- Added three TypeScript Lambda handlers, a DynamoDB repository, and a local replay harness.
- Added a static build for the interactive browser simulator.
- Added SAM infrastructure, tests, CI, and architecture notes.

</details>

---

## Roadmap

- [x] Build and exercise the local Lambda pipeline.
- [x] Add a static dashboard for common delivery and failure scenarios.
- [x] Teach the failure and replay flow with a browser walkthrough and desktop video.
- [x] Document the target architecture and operational trade-offs.

Follow the [issue tracker](https://github.com/OguzGurv2/Relay/issues) for proposed changes.

---

## License

[MIT](LICENSE).
