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

### 4. Local Site Memory

The extension stores lightweight history per site / ATS:

- fields detected
- suggestions created
- suggestions applied
- fields that failed
- fields previously edited by hand

This improves future matching and makes repeated application flows more reliable.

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
    Main extension UI
    Candidate profile editor
    Review-before-fill workflow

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

  lib/types.ts
    Canonical app contracts

  lib/storage.ts
    Local storage schema
    State migration helpers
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
- Tailwind CSS
- Radix UI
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
npm run build
```

The production-ready extension output is generated in `dist/`.

## Usage

### Configure your profile

In the `Profile` tab:

- paste your resume
- add LinkedIn / GitHub / portfolio
- optionally add notes
- click `Generate Profile`
- review generated structured fields
- save your changes

### Configure AI

In the `Settings` tab:

- add your Gemini API key
- choose your preferred model
- optionally add custom instructions

### Review and fill

In the `Fill` tab:

- click `Analyze Current Form`
- inspect generated suggestions
- edit or ignore anything you do not want
- apply approved suggestions

## Privacy Model

This project is intentionally local-first.

### Stored locally

- candidate profile
- raw resume and links
- manual override locks
- UI state
- site history

### Sent externally

The only external request in the current architecture is the prompt sent to the configured Gemini model.

There is no backend, no remote sync, and no telemetry pipeline in this version.

If you want to audit the prompt flow, start here:

- [src/background/index.ts](C:/Users/Win/Documents/GitHub/job-extension/src/background/index.ts)

## Current Compatibility Targets

Initial compatibility focus:

- Greenhouse
- Lever
- Workday
- Ashby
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
- Storage: `chrome.storage.local`
- AI provider: Gemini API

## License

This repository does not currently declare a license.

If you plan to distribute or accept broader community contributions, adding a proper license file should be one of the next steps.
