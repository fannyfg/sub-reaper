# Sub Reaper

**Know what renews. Reap what doesn’t deserve you.**

▶ **Live app:** https://fannyfg.github.io/sub-reaper/

A private, local-first subscription tracker for people who want to know what renews, what it really costs, and what deserves to be reaped.

No account. No bank login. No tracking. Your data stays in your browser unless you turn on anonymous encrypted sync.

![Sub Reaper preview](assets/readme-preview.svg)

## Features

- Use it instantly as a website, or install it as an optional PWA app
- Switch between website and installed app with the same anonymous sync code
- Track weekly, monthly, quarterly and yearly subscriptions
- See normalized monthly and yearly costs
- Upcoming renewals for the next 30 days
- Free trials, paused subscriptions and cancelled (“reaped”) subscriptions
- Estimated yearly savings from cancelled subscriptions
- Cancellation/account links
- Quick Keep, cancellation-link and Edit actions
- Visible Local only / Syncing / Synced / Sync failed state
- Search, status filters and sorting
- Renewal review when a charge date has passed
- Monthly check for subscriptions renewing within 30 days
- Calendar `.ics` export with renewal alerts
- Export and import JSON backups
- Responsive jewellery-editorial interface
- Data stored in `localStorage` by default
- Optional anonymous sync code, with client-side AES-GCM encryption

## Run locally

Open `index.html` in a browser, or serve the folder with any static file server.

## Privacy and anonymous sync

By default, Sub Reaper does not send your subscription data anywhere. Clearing browser site data deletes the local copy, so export a backup first if you want to keep or move it.

Optional sync uses a long anonymous code instead of an account. The same code can be entered on two devices. Subscription data is encrypted in the browser with AES-GCM before it reaches the sync service; the service stores only an encrypted vault identified by a hash. The code is the key: anyone who has it can access the vault, and losing it makes the synced vault unrecoverable.

The static GitHub Pages site cannot store the shared vault by itself. Cross-device sync uses the deployed Cloudflare Worker + D1 API configured as `SYNC_API_BASE` in `script.js`; only encrypted vaults are stored server-side.

## Roadmap

- Browser notifications
- CSV import
- Spending charts by category

Made by [Fanný](https://guns.lol/.fanny).

© 2026 Fanný. All rights reserved.
