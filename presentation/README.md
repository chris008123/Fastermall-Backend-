# Backend presentation

A plain-English explanation of the Fastermall backend: each component, how they connect, the data as ER diagrams in Chen notation, and an audit. Written for people who don't write code.

- **`Fastermall_Backend_Explained.pptx`**: the 65-slide deck, in seven parts (big picture, components, how they connect, journeys, data, safety, audit and next steps). The speaker notes hold the technical details (file names, routes) for developers.
- **`images/`**: every diagram as a PNG (for slides and chat) and an SVG (sharp at any size).

| Image | Shows |
| --- | --- |
| `01-restaurant-analogy` | The backend as a restaurant kitchen: apps, backend, database, outside services |
| `02-who-uses-it` | The five roles and what each can do |
| `03-architecture-map` | Apps, front-door checks, the 20 modules, and outside services |
| `04-request-journey` | The 10 checkpoints every request passes |
| `05-order-lifecycle` | An order from basket to doorstep, with expiry, cancellation and delivery windows |
| `06-payment-flow` | How a Paystack payment is started, confirmed and checked |
| `07-delivery-flow` | Delivery job steps, the handover code, who gets jobs, partner pay |
| `08-laundry-flow` | The 13 laundry stages and multi-vendor rules |
| `09-partner-onboarding` | How a new delivery partner applies and gets started |
| `10-event-bus` | How modules tell each other news |
| `11-data-map` | The 48 database tables in six groups |
| `12-security-layers` | The layers of protection |
| `13-audit-scorecard` | Audit grades for ten areas, after the fixes |
| `14-deploy-flow` | How new code goes live |
| `15-photo-uploads` | What happens to a photo an admin uploads (WebP, resizing, thumbnails) |
| `16-component-map` | What each part of the backend gives the others |
| `17-order-across` | One food order passing through every component |
| `18-preorder-flow` | A pre-order, from choosing to paying on delivery |
| `20-er-notation` | How to read Chen notation |
| `21-er-overview` | The whole system as one ER diagram |
| `22` to `31` (`-er-*`) | One ER diagram per area: people, products, choices, food, orders, custom requests, laundry, delivery, partner account, support |

The deck was last updated on 17 Dec 2026 at `1836a85`. The audit slides still describe 13 Nov 2026.

The audit was first run on `main` at `c26445c` (13 Nov 2026): 708/708 tests, 16 known library vulnerabilities. They show the state after the fixes, at `8972d9e`: 743/743 tests, every code finding fixed except the timers kept by design, and 11 library vulnerabilities left (none critical) pending the NestJS upgrade.

## Regenerating

`source/diagrams.js` draws the images, `source/er.js` draws the ER diagrams and `source/deck.js` builds the deck. They need `sharp` and `pptxgenjs`, which aren't backend dependencies, so install them in a separate folder:

```bash
node source/diagrams.js presentation
node source/er.js presentation prisma/schema.prisma
node source/deck.js presentation <path-to-apply_theme.js>
```

`er.js` stops with an error when a table in the schema is missing from the ER diagrams, so run it after adding a table.
