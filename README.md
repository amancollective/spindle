<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/spindle-logo-on-dark.svg">
    <img src="assets/brand/spindle-logo.svg" alt="Spindle" width="260">
  </picture>
</p>

<p align="center"><b>A clean HubSpot without the Friday spreadsheet.</b><br>Tidy names, phone numbers and emails, link contacts to their companies, mark customers from won deals and find duplicates. Preview every change, keep a log, undo a run.</p>

<p align="center">
  <a href="#get-started"><b>Get started</b></a> ·
  <a href="#the-jobs">The jobs</a> ·
  <a href="#how-it-keeps-your-data-safe">How it keeps your data safe</a> ·
  <a href="https://amancollective.github.io/spindle/">Website</a>
</p>

![A Spindle preview: each change to a contact, with the old value and the new one, ready to apply](docs/example.png)

## What it does

CRM data drifts: phone numbers in six formats, names in capitals, contacts with no company, leads whose deal was won months ago. The usual fix is an export, a spreadsheet and an import, and next month the mess is back.

Spindle is a small app you run yourself, connected to your HubSpot portal with a private app token. It runs four cleanup jobs, always shows you the changes first, and logs every one so you can undo a run.

## The jobs

**Tidy contact details**
- **Names:** words in all capitals or all lower case get proper casing: `JANE o'CONNOR` becomes `Jane O'Connor`, `mcdonald` becomes `McDonald`, `ludwig VAN beethoven` becomes `Ludwig van Beethoven`. Names someone typed with care, like `DeShawn`, `McKenzie` or `da Silva`, are left exactly as they are.
- **Emails:** trimmed and lower case.
- **Phone numbers:** one international format, `+1 415 555 0134`, or the compact `+14155550134` if you prefer. Numbers without a country code are read as your chosen country. Numbers Spindle can't read are listed for you to fix, never guessed.
- **Addresses:** street and city casing, and upper case for states and postcodes.

**Link contacts to companies.** A contact with no company is linked to the company whose domain or website matches their work email (`maria@brightside.io` goes to Brightside, and `tom@sales.northwind.com` to Northwind). Personal addresses like Gmail and Outlook are ignored. If two companies share a domain, the contact is skipped and the preview says so.

**Mark customers from won deals.** Contacts on a won deal, in any pipeline, become customers. Stages only move forward, so a contact who's already an evangelist stays one. Custom stages are left alone.

**Find duplicate contacts.** Contacts with the same email, the same name and phone number, or the same name at the same work domain. Spindle suggests keeping the most recently updated one; you pick, and merge each group yourself. HubSpot decides which values the merged contact keeps.

## How it keeps your data safe

- **Preview first.** Every job shows each change, with the old and new value, before anything is written. Untick anything you want to leave.
- **Never over someone's edit.** Just before writing, Spindle reads each record again. If a value changed after the preview, it's left alone and counted in the result.
- **A log with undo.** Every run is saved with the old values. **Undo** puts them back, except where someone has changed the value again since, and removes links the run made.
- **Merges ask first.** HubSpot can't undo a merge, so Spindle asks before each group and logs it.
- **Automatic only if you say so.** Tidying and linking can run on their own for new and changed contacts, every 15 minutes. Both are off until you turn them on, and every automatic run is in the log and can be undone.
- **Your data stays with you.** Spindle talks only to HubSpot's API. The log and settings are files on your own computer or server.

## Get started

### 1. Try it with made-up data

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/spindle.git
cd spindle
npm install
npm start
```

Open http://localhost:8080. Without a token, Spindle opens a **pretend portal** with ten messy, made-up contacts, so you can try every job, the log and undo. Nothing real is touched.

### 2. Make a HubSpot private app

A private app gives Spindle a token for your portal only. You need to be a super admin in HubSpot.

1. In HubSpot, open **Settings** and search for **Private apps**. Create one called "Spindle".
2. Under **Scopes**, tick these. Each job only needs some of them:

   | Scope | Used for |
   | --- | --- |
   | `crm.objects.contacts.read` and `crm.objects.contacts.write` | Every job |
   | `crm.objects.companies.read` and `crm.objects.companies.write` | Linking contacts to companies |
   | `crm.objects.deals.read` | Marking customers from won deals |

3. Create the app and copy its **access token**. Treat it like a password: anyone with it can change your CRM.

If a job needs a scope you didn't tick, Spindle says which one to add.

### 3. Run Spindle with your token

```bash
HUBSPOT_TOKEN=your-access-token npm start
```

On Windows PowerShell, run `$env:HUBSPOT_TOKEN="your-access-token"` first, then `npm start`.

The top of the page shows your portal number once it's connected. Start with a preview of **Tidy contact details**: it's the easiest to check by eye.

### Running it on a server

On your own computer, Spindle only answers that computer. To run it on a server so your team can use it, or so automatic runs keep going, set `SPINDLE_PASSWORD` and put it behind HTTPS (most hosts do this for you). Your browser asks for the password; any user name works.

**Docker:**

```bash
docker build -t spindle https://github.com/amancollective/spindle.git
docker run -p 8080:8080 -v spindle-data:/data \
  -e HUBSPOT_TOKEN=your-access-token \
  -e SPINDLE_PASSWORD=pick-a-long-password \
  spindle
```

The `-v` part keeps the log in a Docker volume, so undo still works after an update.

**Render:** [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/amancollective/spindle) Press the button and then **Apply**. In your new service, open **Environment**, add `HUBSPOT_TOKEN`, and copy `SPINDLE_PASSWORD`, which Render made for you. The blueprint uses a paid Render plan with a small disk, because the log needs somewhere to live; check Render's pricing for the cost.

## Settings

| Variable | What it does |
| --- | --- |
| `HUBSPOT_TOKEN` | Your private app's access token. Without it, Spindle uses the pretend portal. |
| `SPINDLE_PASSWORD` | A password for the app. Needed to use it from any other computer. |
| `SPINDLE_DATA_DIR` | Where the log and settings are kept. The default is a `data` folder next to Spindle; Docker uses `/data`. |
| `SPINDLE_AUTO_MINUTES` | How often automatic jobs check for new and changed contacts. The default is `15`; `0` turns them off. |
| `SPINDLE_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `HOST`, `PORT` | Where to listen. The default is `127.0.0.1:8080`, so only your computer can reach it. Docker uses `0.0.0.0`. |

The job options (which fixes to make, your country for phone numbers, the phone format and the automatic switches) are set on the page and saved in the data folder.

## Questions

**Does it work with large portals?** Yes. It pages through every contact 100 at a time, writes in batches of 100 and slows down when HubSpot asks. Previews show the first 500 changes on the page; applying includes all of them. Automatic runs look at contacts changed since the last check, using HubSpot's search, which returns up to 10,000 records at a time.

**Does it touch companies or deals?** It reads companies and deals, and links contacts to companies. The only properties it changes are on contacts.

**Is Spindle made by HubSpot?** No. HubSpot is a trademark of HubSpot, Inc.

**Is it free?** Yes, with no paid version of this code.

## Want help?

Spindle is made by **Aman Dudeja**. If you'd like it set up on your HubSpot portal, or CRM cleanup built for your team, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Spindle is released under the [MIT licence](LICENSE). You can use it, change it and run it for your own company or your clients, as long as the licence notice stays with the code. We chose MIT because it's a tool you run against your own CRM, and agencies should be able to adapt it without legal review.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). Phone number rules come from [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) (MIT). The pretend portal's people and companies are made up. The Spindle name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
