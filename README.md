# Print Queue

A website for sending PDFs to a print shop, instead of sending them on WhatsApp. Customers upload a PDF, see the price and get a token. The shopkeeper sees every order on a live dashboard.

**Live website:** https://gurjeet-print-queue.netlify.app

**Try the shopkeeper's dashboard:** https://gurjeet-print-queue.netlify.app/demo (sample orders, no login)

![The order page with a PDF chosen and its preview](docs/order.png)

## The problem

Many print shops take orders on WhatsApp. Files get mixed up, print options are missing, the customer's documents stay on the shop's phone, and prints are wasted when nobody collects them.

## What it does

**For customers**
- Order from the shop counter with a QR code, or from home with a link. No app or account is needed.
- See a preview of the first sheet, the page count and the price before ordering.
- Track the order, chat with the shop and cancel before printing starts.

**For the shopkeeper**
- See orders in New, Printing and Ready columns that update live.
- View and print the PDF inside the dashboard.
- Get a phone or computer notification for new orders, even when the dashboard is closed. Telegram alerts are optional.
- Contact home customers before printing, and get a warning when a phone number has uncollected prints.

| Dashboard | Tracking |
|---|---|
| ![Dashboard with sample orders](docs/dashboard.png) | <img src="docs/tracking.png" alt="Tracking page on a phone" width="260"> |

The screenshots use sample orders.

## How it works

```mermaid
flowchart LR
  C[Customer pages] -->|PDF| S[(Private storage)]
  C -->|order, tracking, chat| D[(Postgres database)]
  D -->|live updates| O[Owner dashboard]
  S -->|PDF| O
  D -->|new order| F[Edge Function]
  F -->|notification| P[Shopkeeper's phone]
```

- **Website:** HTML, CSS and JavaScript with no framework or build step, hosted on Netlify
- **Backend:** Supabase (Postgres, Storage, Auth, Realtime and an Edge Function)
- **PDF preview:** pdf.js
- **Notifications:** Web Push and a service worker

## Privacy and security

- The database calculates the price, so a changed price in the browser has no effect.
- Row Level Security lets only the shop owner read orders and open PDFs.
- Customers open an order with a long random tracking code, not the token number.
- PDFs are deleted when an order is collected, cancelled or not collected.
- Names, phone numbers, file names and chats are deleted 30 days after an order is finished. A [privacy note](https://gurjeet-print-queue.netlify.app/privacy) explains this to customers.
- Uploads are limited to PDFs of up to 20 MB, 60 per hour and 800 MB in total.
- The key in `website/config.js` is Supabase's publishable key, which is meant to be public. No secret keys are in this repository.

## Known limits

- Phone numbers are not verified.
- The upload limit is shared by all customers, so a spammer could block new orders for up to an hour.
- It supports one shop, and payment happens at the counter.

## Run your own copy

1. Create a Supabase project. In the SQL Editor, run the files in `supabase/` in this order: `setup.sql`, `limits.sql`, `upgrade.sql`, `alerts.sql`, `privacy.sql`. Before running `alerts.sql`, replace the project address and publishable key in it with yours.
2. Put the same address and key in `website/config.js`.
3. In Supabase, open Authentication, add a user for the shop owner, then run:
   ```sql
   insert into public.owners (user_id)
   select id from auth.users where email = 'owner@example.com';
   ```
4. Deploy `supabase/functions/notify` as an Edge Function named `notify`, with JWT verification turned off. The function checks its own key. Then run this once to create the notification keys:
   ```sql
   select private.send_push('Setup');
   ```
5. Start the website and open http://localhost:5500. The owner's page is `/dashboard.html`.
   ```bash
   python3 -m http.server 5500 --directory website
   ```

## Project folders

| Folder | Contents |
|---|---|
| `website/` | The pages, styles and scripts that go online |
| `supabase/` | Database setup and the notification function |
| `poster/` | A4 counter poster and QR code |
| `docs/` | Screenshots |

## About this project

Built by Gurjeet, a student at Newton School of Technology, during a semester break. I chose the problem, features and design direction, and tested the website. The code was written with Claude Code.
