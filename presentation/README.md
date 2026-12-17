# Backend presentation

A plain-English explanation of the Fastermall backend: each component, how they connect, the data as ER diagrams in Chen notation, and an audit. Written for people who don't write code.

- **`Fastermall_Backend_Explained.pptx`**: the 86-slide deck, in nine parts. The speaker notes hold the technical details (file names, routes) for developers.
- **`images/`**: every diagram, in a folder named after the part of the deck that uses it. Each is a PNG (for slides and chat) and an SVG (sharp at any size).

| Part of the deck | Folder in `images/` | What is in it |
| --- | --- | --- |
| 1 The big picture | `1-big-picture` | The kitchen picture, who uses it, the architecture, what happens on every tap |
| 2 The components | none | These slides are text and shapes, with no pictures |
| 3 How they connect | `3-how-they-connect` | The component map, the event bus, one order crossing every part |
| 4 The data flow | `4-data-flow` | Data flow diagrams (Gane-Sarson): the key, level 0, level 1, and level 2 for ordering, delivery and laundry |
| 5 The journeys | `5-journeys` | Order, pre-order, payment, delivery, laundry, new partner, photo upload |
| 6 The business rules | `6-business-rules` | How a product is sold, the life of an order, worked money examples |
| 7 The data | `7-er-diagrams` | ER diagrams in Chen notation: the key, everything in one (`02`), everything with attributes (`03`, for printing), then one for each area |
| 8 Safety | `8-safety` | The layers of protection, how new code goes live |
| 9 Audit and next steps | `9-audit` | The scorecard of 13 Nov 2026 |

The business rules come from `BUSINESS_LOGIC.md`.

The deck was last updated on 17 Dec 2026 at `1836a85`. The audit slides still describe 13 Nov 2026.

The audit was first run on `main` at `c26445c` (13 Nov 2026): 708/708 tests, 16 known library vulnerabilities. They show the state after the fixes, at `8972d9e`: 743/743 tests, every code finding fixed except the timers kept by design, and 11 library vulnerabilities left (none critical) pending the NestJS upgrade.

## Regenerating

`source/diagrams.js` draws the images, `source/er.js` draws the ER diagrams and `source/deck.js` builds the deck. They need `sharp` and `pptxgenjs`, which aren't backend dependencies, so install them in a separate folder:

```bash
node source/diagrams.js presentation
node source/er.js presentation prisma/schema.prisma
node source/deck.js presentation <path-to-apply_theme.js>
```

`er.js` stops with an error when a table or a link in the schema is missing from the ER diagrams, so run it after changing the schema.
