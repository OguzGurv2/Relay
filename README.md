<div align="center">

<img src="demo/public/relay-wordmark.svg" width="252" alt="Relay" />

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

## What's New? · v0.1.0

The browser dashboard lets you trace a synthetic media notification from arrival through retries, dead-lettering, and replay. Start with the seeded dead-letter event to see its earlier attempts and preserve its event ID through replay.

Relay is a TypeScript media-ingestion pipeline for synthetic image, audio, and video metadata. It includes three AWS Lambda handlers, a local queue harness, and a static dashboard that simulates the workflow in the browser.

---

## Table of Contents

- [Demo](#demo)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Making It Your Own](#making-it-your-own)
- [Versioning](#versioning)
- [Deploying to Vercel](#deploying-to-vercel)
- [Project Structure](#project-structure)
- [Architecture Notes](#architecture-notes)
- [Customising the Theme](#customising-the-theme)
- [Changelog](#changelog)
- [Roadmap](#roadmap)
- [License](#license)

---

## Demo

<table>
  <tr>
    <td align="center"><b>Desktop</b></td>
    <td align="center"><b>Mobile</b></td>
  </tr>
  <tr>
    <td valign="top"><img src="docs/media/relay-desktop.png" width="760" alt="Desktop dashboard with the queue, asset list, and retry history side by side" /></td>
    <td valign="top"><img src="docs/media/relay-mobile.png" width="240" alt="Mobile dashboard showing an exhausted delivery and its replay control" /></td>
  </tr>
</table>

From **Dead letters**, select `tape-transfer.wav`, click **Replay event**, and use **Step queue** until it shows **Ready**. The asset history retains its earlier failures and original event ID. Queue depth, delivery counts, and time belong to the simulator. Progress is saved in local browser storage.

---

## Features

| Feature | Description |
| --- | --- |
| **Media ingestion** | Parse S3 object-created notifications from an SQS batch and normalise image, audio, and video metadata. |
| **Idempotency and ordering** | Stable event IDs and a conditional DynamoDB transaction preserve the latest asset state across duplicates and delayed deliveries. |
| **Partial batch retries** | Return only failed SQS message IDs. Malformed notifications are audited and acknowledged. |
| **Dead-letter inspection and replay** | Classify failed events in a Lambda handler and replay inspected messages in the local harness with the original event identity. |
| **Asset API** | Read individual assets, paginate by type and status, and inspect processing history. |
| **Browser dashboard** | Submit synthetic events, control queue delivery, and inspect architecture, metrics, and event history. |
| **Verification** | Run unit and handler integration tests, check the SAM template, and build both the Lambda bundles and static demo in GitHub Actions. |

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

Handler integration tests use AWS-shaped fixtures and the local repository. The GitHub Actions pipeline also validates the SAM template and builds the Lambda packages. `.gitlab-ci.yml` provides the equivalent job definition.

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
  public/        SVG wordmark and favicon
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

Dashboard colours and layout live in `demo/src/styles.css`. The SVG wordmark and favicon in `demo/public/` use outlined letterforms so they render consistently across systems.

---

## Changelog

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
- [x] Document the target architecture and operational trade-offs.

Follow the [issue tracker](https://github.com/OguzGurv2/Relay/issues) for proposed changes.

---

## License

[MIT](LICENSE).
