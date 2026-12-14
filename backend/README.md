# Sub Reaper sync API

A tiny Cloudflare Worker + D1 API for anonymous, end-to-end encrypted sync.

The browser derives a vault ID, an auth token and an AES-GCM key from the user's sync code. This API receives only:

- a hashed vault ID in the URL;
- a bearer auth token, stored only as a SHA-256 hash;
- an AES-GCM IV;
- encrypted ciphertext;
- a version number for conflict detection.

It never receives the sync code or readable subscription data.

## Deploy

Deploy your own copy if you want to self-host the sync API.

1. Create a Cloudflare account.
2. Create a D1 database for the sync vaults.
3. Apply `schema.sql` to that database.
4. Copy `wrangler.toml.example` to `wrangler.toml` and insert the D1 database ID.
5. Deploy the Worker with Wrangler.
6. Set `SYNC_API_BASE` in `../script.js` to the deployed Worker URL.
7. Test with two browsers/devices before publishing the site.

## API

- `GET /vaults/:vaultId` with `Authorization: Bearer <authToken>`
- `PUT /vaults/:vaultId` with `{ iv, ciphertext, expectedVersion }`

A stale `expectedVersion` returns `409`, so simultaneous edits do not silently overwrite each other.
