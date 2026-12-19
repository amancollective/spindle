# Contributing to Spindle

Thanks for helping. Spindle changes people's CRM data, so every job must preview first, log what it did and be undoable where HubSpot allows. Changes that keep it careful are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. `npm install` adds one package, `libphonenumber-js`, for phone number rules.

```bash
npm install     # one package: phone number rules
npm run dev     # the app at http://localhost:8080
npm test        # run the tests
```

How it fits together:

| Path | What it does |
| --- | --- |
| `src/fix.js` | The tidy-up rules for one value: name casing, phone numbers, emails and addresses. |
| `src/jobs.js` | Each cleanup job, as a plan of changes worked out from the records. No network. |
| `src/hubspot.js` | Talks to HubSpot's API with your private app token: paging, batches and rate limits. |
| `src/engine.js` | Previews a job, applies a preview, and undoes a run. |
| `src/runs.js` | Keeps a log of every run and every change, as JSON files. |
| `src/handler.js` | The HTTP routes for the app. |
| `site/` | The app: jobs, previews and the log. |
| `test/` | Tests using Node's built-in test runner, with a fake HubSpot. They never touch a real portal. |

## Guidelines

- **Preview first, always.** No job may write to HubSpot without a preview the person has seen, unless they turned on automatic runs for that job.
- **Log every change** with its old value, so the run can be undone.
- **Never call a real HubSpot portal in tests.** The HubSpot client is passed in, so tests use a fake.
- **Leave ambiguous records alone.** When a rule could go two ways, skip the record and say why.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [MIT licence](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
