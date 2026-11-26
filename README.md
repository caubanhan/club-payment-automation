# Club Payment Automation

Automates weekly attendance, billing, and payment reconciliation for a university badminton club (USBC) of **[N] members**. The club runs on Zalo, so the system does too.

Before this project, a club officer did all of this by hand every week: posting the attendance poll, chasing people to vote, copying the voters into a spreadsheet, working out what each person owed, and checking bank notifications one by one to tick off who had paid. Now the only manual step left is the member scanning a QR code.

> This repository is a **showcase**. It contains selected source code from the production system, with secrets, member data, and deployment identifiers removed. The production repositories are private.

<!-- TODO: add a 30-60s demo GIF here: open Mini App -> scan QR -> page flips to "Paid" -->
<!-- ![Demo](docs/demo.gif) -->

## Results

<!-- TODO: replace with real numbers -->
- **[N] members** use it every week, across **[N] sessions** so far
- **[N] payments** reconciled automatically, with no manual checking
- About **[N] hours/week** of officer work removed

## How it works

```mermaid
flowchart LR
    subgraph Zalo
        G[Club group chat]
        MA[Zalo Mini App<br/>React + TypeScript]
    end

    Bot[Node.js bot<br/>zca-js, systemd]
    GW[Cloudflare Worker<br/>auth gateway]
    GAS[Google Apps Script<br/>business logic]
    SH[(Google Sheets)]
    Bank[Bank account] --> SP[SePay]

    Bot -- "poll, reminders, close poll" --> G
    Bot -- "voters -> new date tab<br/>(Sheets API)" --> SH
    MA -- "lookup / link member<br/>client secret" --> GW
    SP -- "webhook on incoming transfer<br/>SePay secret" --> GW
    GW -- "re-signed request" --> GAS
    GAS <--> SH
    MA -. "VietQR code" .-> Bank
```

### The weekly cycle

| When | What happens | Component |
|---|---|---|
| Mon 09:00 | Posts the attendance poll and @mentions everyone | Bot |
| Wed, Thu, Fri | Sends reminders to vote | Bot |
| Fri 21:00 | Locks the poll | Bot |
| Sat 09:00 | Copies the sheet template into a new `DD-MM-YYYY` tab and fills it with the top option's voters, matched to their real names | Bot -> Sheets API |
| After the session | Each member opens the Mini App, sees what they owe, and scans a VietQR code | Mini App |
| Seconds later | The bank transfer triggers a SePay webhook. The system parses the transfer memo and ticks the right row as paid. The Mini App polls and flips to "Paid" | Gateway -> Apps Script |

### Payment reconciliation

The trick is the **transfer memo**. The Mini App generates the QR code with a structured memo already filled in:

```
DH<zaloId> <DD-MM-YYYY> R<row>
```

When the money arrives, Apps Script extracts the memo with a regex. The regex tolerates the prefixes and suffixes that banks and e-wallets add, such as `MBVCB.123...DH... 24102026 R3.CT`. Apps Script then writes **only** to the tab and row named in the memo. That way a late payment for an earlier week never lands on the newest week. A `LockService` lock serializes concurrent webhooks.

### Linking Zalo accounts to members

Members appear in the sheet under their real names. In Zalo they have a Zalo ID and a display name. The Mini App resolves the link in three steps:
1. Find the Zalo ID directly in the current date tab.
2. Otherwise, find it in the `ListStudents` master tab and write it into the date tab.
3. Otherwise, show the names in the current tab that have no Zalo ID yet, so the member can pick theirs. The first successful payment then saves the link permanently.

## Tech stack

| Layer | Tech |
|---|---|
| Mini App | React 18, TypeScript, Tailwind CSS, Vite, `zmp-sdk` / `zmp-ui` |
| Gateway | Cloudflare Workers (edge, serverless) |
| Backend | Google Apps Script, Google Sheets as the database |
| Automation bot | Node.js, `zca-js` (Zalo), `googleapis`, systemd service |
| Payments | VietQR (QR generation), SePay (bank transfer webhooks) |
| Testing | `node:test`, with Apps Script sandboxed in `node:vm` and its APIs mocked |

## Security design

Apps Script web apps are public URLs, so I put a Cloudflare Worker in front of the backend:

- **Two separate secrets, two roles.** `SEPAY_SECRET` may only post payment webhooks. `CLIENT_SECRET` may only do lookups and member linking. The gateway checks that the payload type matches the caller (HTTP 403 otherwise), so the key embedded in the frontend can never mark anything as paid.
- **Defense in depth.** The gateway strips any secret from the caller's body and query, then attaches the secret for the authenticated role. Apps Script checks it again against Script Properties, so calling the Apps Script URL directly does not bypass the gateway.
- **Fails closed.** Missing or identical secrets return 503. Non-JSON upstream responses return 502. Business errors become proper HTTP codes (Apps Script itself always answers 200).
- **No secrets in code.** Wrangler secrets, Script Properties, and `.env` hold all of them.

**Known limitations, and what I would do next:**
- The client secret ships inside the frontend, so it is not user authentication. Next step: verify the Zalo access token server-side.
- There is no rate limiting yet, so anyone with the client key could burn Apps Script quota.
- Reconciliation does not yet check that the transferred amount matches what the member owes, or de-duplicate replayed webhooks by transaction ID.

## Repository layout

```
mini-app/      Zalo Mini App: member lookup, account linking, VietQR payment screen
gateway/       Cloudflare Worker: auth, role checks, proxy to Apps Script
apps-script/   Router (code.gs) and business logic + reconciliation (get.gs)
bot/           Zalo group bot: weekly poll schedule, voter -> Google Sheets sync
test/          End-to-end test: Worker -> Apps Script (in a VM sandbox) -> mock Sheet
```

## Running the tests

```sh
npm test
```

The integration test loads the real Apps Script files into a `node:vm` sandbox with mocked `SpreadsheetApp`, `LockService`, and so on. It then drives requests through the real Worker. It covers:
- both bank memo formats
- the memo pointing at a tab that does not exist or a date that is invalid
- a client key trying to post a payment
- missing secrets and a wrong secret
- someone calling Apps Script directly
- a non-JSON upstream response

## Screenshots

<!-- TODO: add screenshots from the Mini App and the Sheet -->
| Pick your name | Payment QR | Paid |
|---|---|---|
| <!-- ![](docs/mapping.png) --> | <!-- ![](docs/payment.png) --> | <!-- ![](docs/paid.png) --> |
