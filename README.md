# AI Job Autofill

<p align="center">
  <strong>A local-first browser extension for smarter job application autofill.</strong>
</p>

<p align="center">
  Turn your resume, LinkedIn, GitHub, and portfolio into a reusable candidate profile, review AI suggestions before they touch the page, and fill applications with more control and fewer hallucinations.
</p>

<p align="center">
  <a href="https://github.com/RafaelSFDC/job-extension"><img alt="Repo" src="https://img.shields.io/badge/repo-job--extension-111827?style=for-the-badge"></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react&logoColor=white">
  <img alt="Chrome Extension" src="https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white">
  <img alt="Gemini" src="https://img.shields.io/badge/Gemini-2.5%20Flash-1A73E8?style=for-the-badge">
</p>

---

## Table of Contents

- [What It Does](#what-it-does)
- [Why This Project Exists](#why-this-project-exists)
- [Core Capabilities](#core-capabilities)
- [Product Flow](#product-flow)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Usage](#usage)
- [Privacy Model](#privacy-model)
- [Current Compatibility Targets](#current-compatibility-targets)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## What It Does

`AI Job Autofill` is a Chrome extension that helps candidates fill job applications more reliably by combining:

- a generated candidate profile from resume + public links
- deterministic field matching for factual answers
- AI-powered suggestions for ambiguous questions
- a review step before filling
- local memory for repeated application flows

Instead of blindly writing into the page, the extension analyzes the form, builds suggestions, scores risk, and lets the user approve or edit answers first.

## Why This Project Exists

Most job application helpers fail in at least one of these ways:

- they require too much manual setup
- they autofill sensitive fields too aggressively
- they hallucinate facts
- they lose UI state when hidden
- they do not adapt well across ATS platforms

This project was built to move in the opposite direction:

- local-first candidate memory
- safer review-before-fill UX
- structured profile + manual override locks
- ATS-aware metadata extraction
- AI used only where it actually helps

## Core Capabilities

### 1. Smart Candidate Profile

Build a reusable candidate profile from:

- resume text
- LinkedIn URL
- GitHub URL
- portfolio URL
- custom notes

The extension stores two layers of information:

- `rawSources`
- `structuredProfile`

Manual edits can be preserved as locked overrides so regenerated profiles do not wipe important user-controlled values.

### 2. Review-First Autofill

Before writing to the page, the extension:

1. scans the current job form
2. detects field metadata and context
3. resolves obvious fields with deterministic rules
4. sends only unresolved fields to Gemini
5. returns structured suggestions for review

Each suggestion includes:

- `source` → `manual`, `profile`, `rules`, `ai`
- `confidence` → `high`, `medium`, `low`
- `risk` → `low`, `medium`, `high`
- human-readable reasoning

### 3. Floating In-Page Widget

The extension UI runs as a draggable floating widget on the job page.

It supports:

- drag + reposition
- open / minimize
- persistent widget state
- persistent session context while hidden

### 4. Answer Memory

The extension remembers the values you have already given, so you do not start
from zero on every application.

Three fill modes, selected in the `Fill` tab:

- **Remembered** reuses answers from this site or another one. No AI is called.
- **AI empty** fills only the fields still blank, leaving what you typed alone.
- **AI complete** answers every field, including the ones already filled.

Answers are stored in two layers:

- `site` scoped to `domain::ats`, for values specific to one application
- `global`, keyed by the normalized field label, for answers that carry over
  everywhere (notice period, work eligibility, and so on)

Resolution order is site, then global, then the structured profile, then AI.
The global layer is what removes the need to retype at a new company.

When answers are learned:

- after you apply a fill, the values that actually landed on the page
- after you submit a form, or stop typing for 8 seconds

### 5. Local Site Memory

The extension stores lightweight history per site / ATS:

- fields detected
- suggestions created
- suggestions applied
- fields that failed
- fields previously edited by hand

This improves future matching and makes repeated application flows more reliable.

### Storage and isolation

Answer memory lives in IndexedDB owned by the service worker, never by the
content script. That distinction is the security boundary: a content script
runs in an isolated world but shares the *page's* origin, so an IndexedDB handle
opened there would write into the storage of the site being filled, where the
page and any extension with page read access could see it.

Extension storage is isolated per extension ID, so other extensions cannot read
this data. Password fields are never captured, and fields classified as high
risk (salary, sponsorship, work authorization, consent) are never persisted.
Everything stored is listed and deletable under `Settings`.

## Product Flow

### Onboarding

1. Paste your resume
2. Add LinkedIn / GitHub / portfolio
3. Generate a structured profile
4. Review and refine the extracted fields
5. Save manual overrides

### Filling a Job Application

1. Open a job application page
2. Click the extension icon
3. Open the floating widget
4. Click `Analyze Current Form`
5. Review suggestions
6. Apply approved or high-confidence answers

## Screenshots

This repository does not yet ship screenshots.

Recommended future additions:

- floating widget on a job page
- profile generation screen
- review panel with confidence and risk
- example of manual override locks

If you add screenshots later, create a `docs/` or `assets/` folder and reference them here.

## Architecture

```text
src/
  App.tsx
    App shell: header, tabs, panels
    Save / apply actions

  components/
    mode-toggle.tsx        Theme switch (dropdown + radio group)
    profile-completeness.tsx  Progress + per-section checklist
    profile-field-set.tsx  Typed Field/FieldGroup renderer
    suggestion-review-item.tsx  One reviewable suggestion row
    stored-answers.tsx     Inspectable + deletable saved answers
    theme-provider.tsx     next-themes wrapper
    ui/                    shadcn/ui source components (Base UI)

  hooks/
    use-autofill-flow.ts   Scan, apply, generate, save orchestration

  background/index.ts
    Suggestion orchestration
    Deterministic rules
    Prompt routing by field category
    Profile generation logic

  content/index.ts
    DOM scanning
    ATS heuristics
    Page integration
    Floating widget host

  lib/
    types.ts           Canonical app contracts
    storage.ts         Local storage schema + migrations
    messaging.ts       Chrome messaging wrappers
    profile-schema.ts  Zod schema + form value mapping
    completeness.ts    Profile completeness rules
    answers-db.ts      IndexedDB answer memory (service worker only)
    field-capture.ts   Reads already-filled values from the DOM

  index.css            Theme tokens (oklch) + Base layer
```

### UI conventions

Components come from shadcn/ui with the Base UI primitive set and are added as
source code, so they can be edited in place. Forms use `FieldGroup` / `Field`,
overlays and popups handle their own stacking, status colors come from semantic
tokens (`bg-primary`, `text-muted-foreground`), and layout uses `gap-*` rather
than `space-*`. Responsive behavior relies on container queries, so the same UI
adapts inside the 420px in-page widget and a full-width tab.

To add or update a component:

```bash
npx shadcn@latest add <component>
npx shadcn@latest add <component> --dry-run
npx shadcn@latest info
```

### Current internal model

The app is organized around a local-first canonical state:

- `settings`
- `profile.rawSources`
- `profile.structuredProfile`
- `profile.lockedFields`
- `profile.generatedAt`
- `history`

## Tech Stack

- React 19
- TypeScript
- Vite
- CRXJS
- Tailwind CSS v4
- shadcn/ui on Base UI (`base-nova` style)
- React Hook Form
- Zod
- Gemini API

Default model:

- `gemini-2.5-flash`

Optional models exposed in the UI:

- `gemini-2.5-flash`
- `gemini-2.5-flash-lite`
- `gemini-2.5-pro`

## Getting Started

### Clone the repository

```bash
git clone https://github.com/RafaelSFDC/job-extension.git
cd job-extension
```

### Install dependencies

```bash
npm install
```

### Build the extension

```bash
npm run build
```

### Load it in Chrome

1. Open `chrome://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select the `dist` folder

## Development

### Useful commands

```bash
npm run lint
npm test
npm run build
```

The production-ready extension output is generated in `dist/`.

## Usage

### Configure your profile

In the `Profile` tab:

- paste your resume
- add LinkedIn / GitHub / portfolio
- optionally add notes
- click `Generate profile`
- review generated structured fields
- save your changes

### Configure AI

In the `Settings` tab:

- add your Gemini API key
- choose your preferred model
- optionally add custom instructions

### Review and fill

In the `Fill` tab:

- click `Analyze current form`
- inspect each suggestion with its source, confidence and risk
- edit, accept or ignore anything you do not want
- apply `Fill approved` or `Fill high confidence`

## Privacy Model

This project is intentionally local-first.

### Stored locally

- candidate profile
- raw resume and links
- manual override locks
- UI state
- site history
- learned answers (IndexedDB, scoped per site unless promoted)
- Gemini API key in `chrome.storage.session` when available, so it is cleared
  when Chrome exits instead of staying in plaintext on disk; on browsers
  without session storage it falls back to `chrome.storage.local`

### Sent externally

The only external request in the current architecture is the prompt sent to the configured Gemini model.

There is no backend, no remote sync, and no telemetry pipeline in this version.

If you want to audit the prompt flow, start here:

- [src/background/index.ts](src/background/index.ts)

## Current Compatibility Targets

Initial compatibility focus:

- Greenhouse
- Lever
- Workday
- Ashby
- SmartRecruiters
- Workable
- iCIMS
- Taleo
- SuccessFactors
- BambooHR
- Jobvite
- Personio
- Teamtailor
- Recruitee
- Breezy
- JazzHR
- Comeet
- Pinpoint
- Rippling
- generic form fallback

The extension already includes provider-aware detection, but this is still an evolving area and real-world form variance is expected.

## Roadmap

### Reliability

- better support for custom ATS widgets
- stronger field confidence scoring
- better handling for multi-step forms
- richer select / combobox support

### Product UX

- screenshots and demo GIFs
- better profile completeness guidance
- import/export profile backup
- richer review filters and bulk actions

### Engineering

- automated test coverage for representative forms
- more provider-specific adapters
- stronger form replay diagnostics

## Contributing

Contributions are welcome, especially around:

- ATS compatibility fixes
- better field detection heuristics
- UX polish in the review flow
- safer prompt design
- accessibility improvements

When opening an issue or PR, the most helpful context is:

- the target site / ATS
- what field failed
- what the extension detected
- what result you expected
- screenshots or DOM snippets when possible

## Repository Notes

- Manifest version: Chrome Extension MV3
- UI runtime: in-page floating widget
- Storage: `chrome.storage.local` for profile and settings, `chrome.storage.session` for the API key and the in-progress review, IndexedDB for learned answers
- AI provider: Gemini API (`@google/genai`)

## License

MIT - see [LICENSE](LICENSE).
