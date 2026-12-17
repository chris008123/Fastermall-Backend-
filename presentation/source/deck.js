// Builds presentation/Fastermall_Backend_Explained.pptx
const path = require('path');
const fs = require('fs');
const pptxgen = require('pptxgenjs');
const { applyTheme } = require(process.argv[3]);

const OUT = process.argv[2];
const IMG = path.join(OUT, 'images');
const FILE = path.join(OUT, 'Fastermall_Backend_Explained.pptx');

const THEME = {
  name: 'Fastermall Teal',
  headFontFace: 'Cambria',
  bodyFontFace: 'Calibri',
  colors: {
    dk1: '1D2B33', lt1: 'FFFFFF', dk2: '0B4F5C', lt2: 'F0F8F9',
    accent1: '1F7A8C', accent2: 'E07B2A', accent3: '2E7D4F', accent4: '5B4B9A', accent5: 'B83227', accent6: 'B7791F',
    hlink: '1F7A8C', folHlink: '5B4B9A',
  },
};
const HEX = THEME.colors;

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5
pres.title = 'Fastermall Backend Explained';
pres.subject = 'How the backend works, its components, its data (ER diagrams) and an audit';
pres.author = 'Fastermall';
pres.company = 'Fastermall';
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
const C = pres.SchemeColor;

const W = 13.333, H = 7.5, M = 0.6;
const FOOT = 'Fastermall backend \u00B7 explained \u00B7 updated 17 Dec 2026';

// ── layouts ──────────────────────────────────────────────────────────
pres.defineSlideMaster({
  title: 'TITLE_DARK',
  background: { color: HEX.dk2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: M, y: 2.0, w: 10.5, h: 1.8, fontSize: 48, bold: true, color: C.background1, valign: 'bottom', align: 'left', margin: 0 }, text: 'Title' } },
    { placeholder: { options: { name: 'body', type: 'body', x: M, y: 4.0, w: 10.5, h: 1.4, fontSize: 20, color: C.background2, valign: 'top', margin: 0 }, text: 'Subtitle' } },
  ],
});
pres.defineSlideMaster({
  title: 'SECTION_DARK',
  background: { color: HEX.dk2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: 2.2, y: 2.5, w: 10, h: 1.2, fontSize: 40, bold: true, color: C.background1, valign: 'bottom', align: 'left', margin: 0 }, text: 'Section' } },
    { placeholder: { options: { name: 'body', type: 'body', x: 2.2, y: 3.85, w: 10, h: 1.2, fontSize: 20, color: C.background2, valign: 'top', margin: 0 }, text: 'What this part covers' } },
  ],
  slideNumber: { x: 12.2, y: 6.95, w: 0.6, h: 0.3, fontSize: 10, color: C.background2, align: 'right' },
});
pres.defineSlideMaster({
  title: 'CONTENT',
  background: { color: HEX.lt1 },
  margin: [0.5, 0.6, 0.7, 0.6],
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: M, y: 0.35, w: W - 2 * M, h: 0.85, fontSize: 32, bold: true, color: C.text2, valign: 'middle', align: 'left', margin: 0 }, text: 'Title' } },
    { text: { text: FOOT, options: { x: M, y: 6.95, w: 8, h: 0.3, fontSize: 10, color: '5B6B73', margin: 0 } } },
  ],
  slideNumber: { x: 12.2, y: 6.95, w: 0.53, h: 0.3, fontSize: 10, color: '5B6B73', align: 'right' },
});

let section = '';
const sec = (title) => { section = title; pres.addSection({ title }); };
const slide = (master = 'CONTENT') => pres.addSlide({ masterName: master, sectionTitle: section });
const title = (s, t) => s.addText(t, { placeholder: 'title' });

function imgSize(name) {
  const svg = fs.readFileSync(path.join(IMG, name + '.svg'), 'utf8');
  const m = svg.match(/width="(\d+)" height="(\d+)"/);
  return { w: +m[1], h: +m[2] };
}
// Fit an image into a box, centred horizontally, top-aligned.
function image(s, name, box, alt) {
  const { w, h } = imgSize(name);
  const r = Math.min(box.w / w, box.h / h);
  const iw = w * r, ih = h * r;
  s.addImage({ path: path.join(IMG, name + '.png'), x: box.x + (box.w - iw) / 2, y: box.y, w: iw, h: ih, altText: alt, objectName: name });
  return box.y + ih;
}
function caption(s, text, y, opts = {}) {
  s.addText(text, { x: M, y, w: W - 2 * M, h: 0.45, fontSize: 15, italic: true, color: C.text2, align: 'center', margin: 0, isTextBox: true, ...opts });
}
function card(s, x, y, w, h, head, body, col, opts = {}) {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: opts.fill || HEX.lt2 }, line: { color: col, width: 1.25 }, objectName: 'card ' + head });
  if (opts.num !== undefined) {
    s.addShape(pres.shapes.OVAL, { x: x + 0.22, y: y + 0.22, w: 0.5, h: 0.5, fill: { color: col }, line: { color: col } });
    s.addText(String(opts.num), { x: x + 0.22, y: y + 0.22, w: 0.5, h: 0.5, fontSize: 16, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', margin: 0, isTextBox: true });
  }
  const tx = x + (opts.num !== undefined ? 0.85 : 0.25);
  s.addText(head, { x: tx, y: y + 0.18, w: w - (tx - x) - 0.2, h: 0.55, fontSize: opts.headSize || 18, bold: true, color: col, valign: 'middle', margin: 0, isTextBox: true });
  s.addText(body, { x: x + 0.25, y: y + 0.8, w: w - 0.45, h: h - 0.95, fontSize: opts.bodySize || 14, color: C.text1, valign: 'top', margin: 0, isTextBox: true, paraSpaceAfter: 4 });
}
// One component: what it does, what it relies on, who it tells, its records.
function component(t, col, { does, uses, tells, keeps, rule, notes, labels }) {
  const s = slide(), color = HEX[col];
  const [l1, l2, l3, l4] = labels || ['What it does', 'Relies on', 'Tells or feeds', 'Records it keeps'];
  title(s, t);
  const list = (items) => items.map((text, i) => ({ text, options: { bullet: { indent: 14 }, breakLine: i < items.length - 1 } }));
  const panel = (x, y, w, h, head, items, big) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.1, fill: { color: big ? HEX.lt2 : HEX.lt1 }, line: { color, width: 1.25 }, objectName: 'panel ' + head });
    s.addText(head, { x: x + 0.25, y: y + 0.12, w: w - 0.5, h: 0.4, fontSize: big ? 20 : 16, bold: true, color, valign: 'middle', margin: 0, isTextBox: true });
    s.addText(list(items), { x: x + 0.25, y: y + (big ? 0.7 : 0.53), w: w - 0.45, h: h - (big ? 0.85 : 0.6), fontSize: big ? 20 : 14, color: C.text1, valign: 'top', margin: 0, isTextBox: true, paraSpaceAfter: big ? 12 : 1 });
  };
  panel(M, 1.35, 6.75, 4.3, l1, does, true);
  panel(7.65, 1.35, 5.08, 1.34, l2, uses);
  panel(7.65, 2.83, 5.08, 1.34, l3, tells);
  panel(7.65, 4.31, 5.08, 1.34, l4, keeps);
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: M, y: 5.87, w: W - 2 * M, h: 0.8, rectRadius: 0.1, fill: { color }, line: { color }, objectName: 'rule' });
  s.addText(rule, { x: M + 0.3, y: 5.87, w: W - 2 * M - 0.6, h: 0.8, fontSize: 17, bold: true, color: 'FFFFFF', valign: 'middle', margin: 0, isTextBox: true });
  s.addNotes(notes);
}
// One ER diagram with a sentence under it.
function er(t, name, alt, say, notes) {
  const s = slide();
  title(s, t);
  const y = image(s, name, { x: 0.45, y: 1.2, w: W - 0.9, h: 5.2 }, alt);
  caption(s, say, Math.min(y + 0.06, 6.43));
  s.addNotes(notes);
}
// A full-width table: first row is the heading, first column is bold.
function grid(s, rows, colW, o = {}) {
  const data = rows.map((r, i) => r.map((x, j) => ({ text: x, options: i === 0
    ? { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } }
    : { bold: j === 0, color: j === 0 ? HEX.accent1 : HEX.dk1, fill: { color: i % 2 ? HEX.lt2 : 'FFFFFF' } } })));
  s.addTable(data, { x: o.x ?? M, y: o.y ?? 1.35, w: colW.reduce((a, b) => a + b, 0), colW, fontSize: o.size || 14, color: HEX.dk1, border: { type: 'none' }, margin: [3, 7, 3, 7], valign: 'middle', rowH: o.rowH || 0.6, objectName: o.name || 'table' });
}
// One picture with a sentence under it.
function picture(t, name, alt, say, notes) {
  const s = slide();
  title(s, t);
  const y = image(s, name, { x: 0.5, y: 1.2, w: W - 1, h: 5.15 }, alt);
  caption(s, say, Math.min(y + 0.07, 6.42));
  s.addNotes(notes);
}
const IMGBOX = { x: M, y: 1.3, w: W - 2 * M, h: 5.05 };

// ════════════════════════════════════════════════════════════════════
sec('Introduction');
{
  const s = slide('TITLE_DARK');
  s.addText('How the Fastermall backend works', { placeholder: 'title' });
  s.addText('A plain-English tour of the system behind the Customer app, the Delivery app and the Admin console, part by part: what each one does, how they connect, how the data flows, and the business rules.', { placeholder: 'body' });
  s.addText('Updated 17 December 2026 \u00B7 main branch at commit 1836a85', { x: M, y: 6.6, w: 10, h: 0.4, fontSize: 13, color: HEX.lt2, margin: 0, isTextBox: true });
  s.addNotes('Welcome. This deck explains the Fastermall backend to people who do not write code. Every picture in it is also saved separately in the images folder. It goes part by part, then shows how the parts connect, how data flows, the business rules, and the data as ER diagrams in Chen notation. The last part is the audit of 13 November 2026 and what is left to do.');
}
{
  const s = slide();
  title(s, 'What this deck covers');
  const parts = [
    ['The big picture', 'What a backend is, who uses it, and the numbers', HEX.accent1],
    ['The components', 'One slide for each app and each part of the backend', HEX.accent2],
    ['How they connect', 'The map, the news they share, one order crossing them all', HEX.accent3],
    ['The data flow', 'Data flow diagrams, from the whole system down to the steps', HEX.accent4],
    ['The journeys', 'Orders, pre-orders, payments, deliveries, laundry, partners', HEX.accent6],
    ['The business rules', 'Prices, times, cancelling, refunds, limits and pay', HEX.accent5],
    ['The data', 'ER diagrams in Chen notation, covering all 48 tables', HEX.accent1],
    ['Safety', 'How information is protected and how new code goes live', HEX.accent2],
    ['Audit and next steps', 'The November check, and what is left to do now', HEX.accent3],
  ];
  parts.forEach(([h, b, col], i) => {
    card(s, M + (i % 3) * 4.1, 1.35 + Math.floor(i / 3) * 1.62, 3.93, 1.48, h, b, col, { num: i + 1, bodySize: 14, headSize: 18 });
  });
  s.addText('No coding knowledge needed. Technical words are explained in the glossary at the end.', { x: M, y: 6.35, w: W - 2 * M, h: 0.4, fontSize: 16, italic: true, color: C.text2, margin: 0, isTextBox: true });
  s.addNotes('Nine parts. If you only have five minutes, read the restaurant picture, the component map (Part 3), the level 1 data flow (Part 4) and “Four ways to buy” (Part 6).');
}

// ════════════════════════════════════════════════════════════════════
sec('The big picture');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 1 · The big picture', { placeholder: 'title' });
  s.addText('What the backend is, who uses it, and how the pieces fit together', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'The backend is the kitchen behind the apps');
  const y = image(s, '1-big-picture/01-restaurant-analogy', IMGBOX, 'Restaurant analogy: apps are the dining room, the backend is the kitchen, the database is the pantry, outside services are helpers');
  caption(s, 'The apps never touch the stored data directly. They ask the backend, which checks every request first.', y + 0.1);
  s.addNotes('Think of a restaurant. Customers sit in the dining room (the apps on their phones). They never walk into the pantry (the database). They hand an order to the kitchen (the backend), which checks it, works out the price, cooks it, and sends back the result. The kitchen also uses outside helpers: Paystack takes the money, email and phone push carry messages, Supabase storage keeps photos, Google confirms who someone is.');
}
{
  const s = slide();
  title(s, 'The backend by the numbers');
  const stats = [
    ['20', 'departments (modules)', 'each owns one area, such as orders or laundry', HEX.accent1],
    ['236', 'doors (API routes)', 'the exact requests the apps are allowed to make', HEX.accent2],
    ['48', 'tables of data', 'all drawn in the ER diagrams in Part 7', HEX.accent4],
    ['57', 'database updates', 'migrations, small dated changes to the structure', HEX.accent6],
    ['1,212', 'automatic tests', 'all passing on 17 Dec 2026, in 91 test files', HEX.accent3],
    ['280', 'saved changes (commits)', 'since the project started on 10 Sep 2026', HEX.accent5],
  ];
  stats.forEach(([n, l, d, col], i) => {
    const x = M + (i % 3) * 4.1, y = 1.45 + Math.floor(i / 3) * 2.65;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 3.85, h: 2.4, rectRadius: 0.12, fill: { color: HEX.lt2 }, line: { color: HEX.lt2 }, objectName: 'stat ' + l });
    s.addText(n, { x: x + 0.3, y: y + 0.2, w: 3.3, h: 1.0, fontSize: 54, bold: true, color: col, fontFace: THEME.headFontFace, margin: 0, isTextBox: true });
    s.addText(l, { x: x + 0.3, y: y + 1.2, w: 3.3, h: 0.4, fontSize: 17, bold: true, color: C.text1, margin: 0, isTextBox: true });
    s.addText(d, { x: x + 0.3, y: y + 1.6, w: 3.3, h: 0.65, fontSize: 14, color: '5B6B73', margin: 0, isTextBox: true, valign: 'top' });
  });
  s.addNotes('Built with NestJS (a TypeScript framework for servers), Prisma (the tool that talks to the database) and Supabase Postgres (the hosted database). It runs on Render. Numbers were counted directly from the code on 17 December 2026.');
}
{
  const s = slide();
  title(s, 'Five kinds of people use it');
  const y = image(s, '1-big-picture/02-who-uses-it', IMGBOX, 'The five roles: customer, delivery partner, vendor, laundry staff, admin, and what each can do');
  caption(s, 'Each person signs in with a role. The role decides which doors (routes) they may open.', y + 0.1);
  s.addNotes('Customers have their own accounts. Everyone else is staff, with one of four roles: delivery partner, vendor, laundry staff or admin. The backend checks the role on every request, so a customer can never open an admin screen, and laundry staff only see orders for their own laundry.');
}
{
  const s = slide();
  title(s, 'How the pieces connect');
  const y = image(s, '1-big-picture/03-architecture-map', IMGBOX, 'Architecture: three apps pass through a front door of checks into 20 modules, which use the database, storage, Paystack, email, push and Google');
  caption(s, 'One program (a “modular monolith”): separate departments inside, deployed as a single unit.', y + 0.1);
  s.addNotes('Left: the three apps. Middle-left: the front door, where every request is checked. Centre: the 20 departments grouped by purpose. Right: the outside services. A modular monolith is one program with clear internal walls. It is simpler to run than many small services and can be split later if needed.');
}
{
  const s = slide();
  title(s, 'What each department does');
  const rows = [
    ['identity', 'Customer sign-up, email codes, login, Google sign-in'],
    ['staff', 'Staff logins, sessions, password resets, deactivation'],
    ['partner-applications', 'People apply to deliver; admins approve or reject'],
    ['addresses', 'Customers’ saved delivery addresses'],
    ['marketplace', 'Products, sizes, options, photos, reviews'],
    ['food', 'Food vendors, menus, choices and add-ons'],
    ['orders', 'Baskets become orders; prices, stock, windows, cancelling'],
    ['preorders', 'Made-to-order dates; custom requests and quotes'],
    ['laundry', 'Laundry vendors, price lists, 13-stage orders, ratings'],
    ['payments', 'Paystack checkout, verification, refunds'],
  ];
  const rows2 = [
    ['logistics', 'Delivery jobs, codes, wallet, documents, ratings'],
    ['notifications', 'In-app messages, phone push, announcements'],
    ['support', 'Help tickets and replies'],
    ['promotions', 'Pop-up offers in the app, scheduled by admins'],
    ['faq', 'Frequently asked questions'],
    ['legal', 'Privacy policy, terms and other legal pages'],
    ['admin', 'Dashboards, lists, revenue, audit log'],
    ['settings', 'Fees, maintenance mode, WhatsApp number'],
    ['app-config', 'Minimum app versions, support contacts, links'],
    ['jobs', 'Regular clean-ups, such as cancelling unpaid orders'],
  ];
  const mk = (rs) => [
    [{ text: 'Department', options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } } }, { text: 'In plain English', options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } } }],
    ...rs.map(([a, b], i) => [{ text: a, options: { bold: true, color: HEX.dk2, fill: { color: i % 2 ? 'FFFFFF' : HEX.lt2 } } }, { text: b, options: { fill: { color: i % 2 ? 'FFFFFF' : HEX.lt2 } } }]),
  ];
  const topt = { fontSize: 13, color: HEX.dk1, border: { type: 'none' }, margin: [3, 6, 3, 6], valign: 'middle', rowH: 0.45 };
  s.addTable(mk(rows), { x: M, y: 1.35, w: 5.95, colW: [1.95, 4.0], ...topt, objectName: 'departments table 1' });
  s.addTable(mk(rows2), { x: 6.78, y: 1.35, w: 5.95, colW: [1.6, 4.35], ...topt, objectName: 'departments table 2' });
  s.addNotes('Each department lives in its own folder under src/modules. Inside each: a controller (the list of doors), a service (the rules), and DTOs (the shape of allowed forms). Shared tools such as login checks, the audit log and error formatting live in src/shared.');
}
{
  const s = slide();
  title(s, 'What happens on every tap');
  const y = image(s, '1-big-picture/04-request-journey', IMGBOX, 'Ten checkpoints every request passes, from tracking number to audit log');
  caption(s, 'Steps 3 to 6 are the gatekeepers. If any says no, nothing is changed.', y + 0.1);
  s.addNotes('Every time someone taps a button, the app sends a request. It gets a tracking number, passes a speed limit (to stop guessing attacks), proves who it is with a login token, proves it is allowed, and has its form checked. Only then does the department do the work. Every answer has the same tidy shape, and every change made by an admin is written to a logbook.');
}

// ════════════════════════════════════════════════════════════════════
sec('The components');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 2 · The components', { placeholder: 'title' });
  s.addText('The three apps, then each part of the backend: what it does, who it depends on, and what it keeps', { placeholder: 'body' });
}
const APP = ['What people do in it', 'Talks to', 'Gets news from', 'Remembers on the device'];
component('The Customer app', 'accent1', {
  labels: APP,
  does: ['Shop the marketplace, choosing size, colour and other options', 'Order food with extras, and book laundry', 'Pre-order items that are made for them', 'Pay by Mobile Money or card, and follow every order', 'Rate riders, shops and laundries, and ask for help'],
  uses: ['The backend, for everything it shows', 'Paystack’s payment page, and Google to sign in'],
  tells: ['Push notifications', 'The in-app message list'],
  keeps: ['The login pass', 'The basket'],
  rule: 'The app never decides a price. It shows what the backend says.',
  notes: 'Built with Expo and React Native for Android and iPhone. The product choices, pre-order and rider rating screens are finished in code and reach phones with the next build.',
});
component('The Delivery app', 'accent2', {
  labels: APP,
  does: ['Apply to become a delivery partner', 'Go online and claim paid food jobs', 'Move each job forward one step at a time', 'Enter the customer’s 6-digit code to finish', 'See earnings and ratings, and cash out'],
  uses: ['Delivery, for jobs and the wallet', 'Accounts, to apply and sign in'],
  tells: ['Push notifications for new jobs', 'Messages about cash-outs and documents'],
  keeps: ['The login pass'],
  rule: 'A job is only finished with the code the customer holds.',
  notes: 'Also built with Expo. Partners take food jobs only; marketplace and laundry trips are done by admins. Jobs, earnings, ratings and cash-outs all go through the logistics module.',
});
component('The Admin console', 'accent5', {
  labels: APP,
  does: ['See the dashboard, orders, revenue and refunds', 'Manage products, choices, food, laundries and offers', 'Handle marketplace and laundry deliveries', 'Approve partners, pay cash-outs, answer tickets', 'Change fees, opening days and switches'],
  uses: ['Every part of the backend'],
  tells: ['Alerts, such as a failed delivery or refund'],
  keeps: ['The login pass, in the browser'],
  rule: 'Every change an admin makes is written in a logbook.',
  notes: 'A website built with React and Vite. Its screens: Dashboard, Orders, Pre-orders, Commerce, Laundry, Deliveries, Finance, People, Staff, Content, System.',
});
component('Accounts and access', 'accent1', {
  does: ['Signs customers up with an email code or Google', 'Signs staff in, each with a role', 'Takes applications and turns approved ones into accounts', 'Keeps customers’ saved addresses', 'Locks an account after 5 wrong passwords'],
  uses: ['Email, to send codes', 'Google, for Google sign-in'],
  tells: ['Every part: who is asking, and what they may do'],
  keeps: ['Customer, Address, Phone', 'Staff member, Login session, Application'],
  rule: 'Customers and staff have separate accounts, so one can never open the other’s doors.',
  notes: 'Modules: identity, staff, partner-applications, addresses. Staff roles: ADMIN, VENDOR, LAUNDRY_STAFF, DELIVERY_PARTNER.',
});
component('Marketplace', 'accent3', {
  does: ['Lists products by category, with photos and reviews', 'Gives a product sizes, each with its own stock', 'Gives it other choices, such as Color: Brown, Black', 'Marks a product as in stock or pre-order, never both'],
  uses: ['File storage, for photos', 'Settings, for the fee of each weight class'],
  tells: ['Orders: the real price, and what is in stock', 'Pre-orders: which products are made to order'],
  keeps: ['Product, Category, Shop, Photo, Review', 'Size, Attribute, Option'],
  rule: 'Every option costs the same as the product. Only sizes are counted separately.',
  notes: 'Module: marketplace. A product can have up to 5 attributes including sizes, with up to 30 options each.',
});
component('Food', 'accent3', {
  does: ['Lists food vendors, their menus and whether they are open', 'Adds choices to a dish, such as “extra egg +GH₵2”', 'Checks the rules of each choice: at least, and at most', 'Lets a vendor look after their own menu'],
  uses: ['Accounts, to know which vendor is signed in', 'File storage, for dish photos'],
  tells: ['Orders: the dish price, extras and delivery fee'],
  keeps: ['Food category, Food vendor, Menu item', 'Option group, Option'],
  rule: 'Each vendor has their own delivery fee. Food is paid in full when ordering.',
  notes: 'Module: food. Vendors are staff accounts with the VENDOR role and can only touch menus they own.',
});
component('Orders', 'accent2', {
  does: ['Turns a basket into an order, with prices it looks up itself', 'Holds the stock, and gives it back if the order fails', 'Lets customers pick and move a delivery time', 'Lets customers cancel until preparing starts', 'Cancels orders that are never paid'],
  uses: ['Marketplace and Food, for prices', 'Accounts for the address, Settings for fees'],
  tells: ['Payments: “an order was created”', 'Notifications: “the status changed”'],
  keeps: ['Order', 'Order line'],
  rule: 'Orders is the meeting point: almost every other part feeds it or reacts to it.',
  notes: 'Module: orders. At most two unpaid orders per customer. Unpaid orders expire after 30 minutes, 2 hours once a payment was started, or 48 hours for a pre-order fee.',
});
component('Pre-orders', 'accent2', {
  does: ['Sells items that are made after they are ordered', 'Shows the fee, the price and the day before paying', 'Fixes the delivery day once the fee is paid', 'Still handles custom requests: photos, a quote, yes or no'],
  uses: ['Marketplace, for the product and its choices', 'Settings, for fees and open days'],
  tells: ['Orders: each pre-order is an order', 'Notifications: “your delivery day is fixed”'],
  keeps: ['Order, marked as a pre-order', 'Custom request, Request photo'],
  rule: 'A pre-order arrives 3 days after the fee is paid, not 3 days after ordering.',
  notes: 'Dates live in the preorders module; buying goes through the normal order route with the pre-order rules. If the day is closed, the delivery moves to the next open day. Custom requests can be hidden with the customPreOrdersEnabled setting.',
});
component('Laundry', 'accent4', {
  does: ['Lets customers choose a laundry and book a pickup', 'Keeps each laundry’s own price list', 'Moves clothes through 13 stages, with tagged items', 'Works out commission and what each laundry is owed'],
  uses: ['Accounts, for the address and the staff', 'Settings, for fees'],
  tells: ['Payments: “laundry was booked”', 'Notifications: every new stage'],
  keeps: ['Laundry, Price list item, Laundry payout', 'Laundry order, Laundry line, Laundry review'],
  rule: 'Laundry staff only ever see orders for their own laundry.',
  notes: 'Module: laundry. Collection and return are between 5 and 8 PM. Commission is taken on the washing price, not the delivery fee.',
});
component('Delivery', 'accent4', {
  does: ['Opens a job when an order is paid', 'Offers food jobs to partners, and the rest to admins', 'Makes sure only one person can claim a job', 'Checks the 6-digit code at the door', 'Keeps the rider’s wallet, documents and ratings'],
  uses: ['Payments: “paid” starts a job', 'Accounts, to know the rider'],
  tells: ['Notifications: new job, on the way, delivered', 'Orders: the order has arrived'],
  keeps: ['Delivery, Status step, Delivery partner', 'Document, Earning, Cash-out, Rider rating'],
  rule: 'No payment, no delivery: nobody is offered a job until it is paid for.',
  notes: 'Module: logistics. A partner carries at most 3 food jobs at once. Cash-outs need a transfer reference, and a second admin above GHS 200. When money is due on delivery, the job cannot be completed until it is paid.',
});
component('Payments', 'accent5', {
  does: ['Opens a bill as soon as an order exists', 'Starts the Paystack page for Mobile Money or card', 'Asks Paystack directly whether the money arrived', 'Takes the second payment when goods arrive', 'Sends refunds, and alerts admins if one fails'],
  uses: ['Orders and Laundry: “created” opens a bill', 'Paystack, which moves the money'],
  tells: ['Delivery and Orders: “the money arrived”', 'Notifications: “paid”, “refunded”'],
  keeps: ['Payment: one or two for each order'],
  rule: 'The amount always comes from the saved order, never from the phone.',
  notes: 'Module: payments. Paystack webhooks are signature-checked and then re-confirmed. An order can have a checkout payment and a balance payment.',
});
component('Notifications', 'accent6', {
  does: ['Saves each message in the person’s in-app list', 'Sends it to their phone as a push', 'Sends announcements from admins', 'Respects what each partner has switched off'],
  uses: ['News from the other parts', 'Expo, which delivers the push'],
  tells: ['Customers, partners and admins'],
  keeps: ['Notification', 'Phone, for where to send the push'],
  rule: 'Notifications only listens. It never changes an order itself.',
  notes: 'Module: notifications. It subscribes to the events on the event bus and turns each into plain words for the right person.',
});
component('Help and content', 'accent6', {
  does: ['Takes help tickets and the replies from admins', 'Shows pop-up offers on the days they are planned', 'Publishes the list of common questions', 'Publishes the privacy policy and terms'],
  uses: ['File storage, for offer pictures', 'Notifications, to announce an offer'],
  tells: ['Notifications: “a reply was posted”'],
  keeps: ['Support ticket, Ticket reply', 'Promotion, FAQ, Legal page'],
  rule: 'Admins can change all of this without a new version of the app.',
  notes: 'Modules: support, promotions, faq, legal.',
});
component('Running the platform', 'accent5', {
  does: ['Gives admins their dashboard, lists and revenue', 'Keeps the logbook of admin changes', 'Holds the fees, open days and on/off switches', 'Tells old app versions to update', 'Runs clean-ups, such as cancelling unpaid orders'],
  uses: ['Every part, to read its numbers'],
  tells: ['Every part: fees, days and switches', 'Orders, Laundry, Delivery: “time to clean up”'],
  keeps: ['Setting', 'Admin log'],
  rule: 'Fees and days are settings, so changing one needs no programmer.',
  notes: 'Modules: admin, settings, app-config, jobs. Clean-ups run inside the server and can also be started by an outside timer with a secret (POST /internal/jobs/run).',
});

// ════════════════════════════════════════════════════════════════════
sec('How they connect');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 3 · How they connect', { placeholder: 'title' });
  s.addText('What each part gives the others, the news they share, and one order passing through all of them', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'The map: what each part gives the others');
  const y = image(s, '3-how-they-connect/01-component-map', { x: M, y: 1.25, w: W - 2 * M, h: 5.15 }, 'Component map: accounts, settings and clean-up jobs support marketplace, food, pre-orders and laundry, which feed orders, payments, delivery and notifications');
  caption(s, 'Solid arrows carry work from one part to the next. Dashed arrows carry news to people.', y + 0.06);
  s.addNotes('Read it from left to right. Accounts, settings and clean-up jobs support the four things customers can buy. Marketplace, food and pre-orders all become an order; laundry has its own kind of order. Either kind opens a payment, and a proven payment opens a delivery. Laundry also sends news straight to notifications.');
}
{
  const s = slide();
  title(s, 'How departments tell each other news');
  const y = image(s, '3-how-they-connect/02-event-bus', IMGBOX, 'Event bus: departments post events, notifications, payments and logistics listen');
  caption(s, 'A department can change inside without breaking the others.', y + 0.1);
  s.addNotes('Instead of departments calling each other directly, they post announcements such as “order created” or “payment successful”. Others listen and react. For example, when a payment succeeds, Logistics opens the delivery job and Notifications tells the customer. This keeps the code tidy and easy to extend.');
}
{
  const s = slide();
  title(s, 'Who tells whom, and what happens next');
  const rows = [
    ['Orders', 'An order was created', 'Payments opens the bill', 'The customer sees “Order placed”'],
    ['Laundry', 'A laundry order was booked', 'Payments opens the bill', 'The customer'],
    ['Payments', 'The money arrived', 'Delivery opens the job; a pre-order gets its date', 'The customer, then riders or admins'],
    ['Payments', 'Money was sent back, or that failed', 'An admin steps in if it failed', 'The customer, or every admin'],
    ['Delivery', 'A job was claimed, moved on or failed', 'The order follows the job', 'The customer; admins too if it failed'],
    ['Laundry', 'Clothes reached a new stage', 'Nobody: it is only news', 'The customer'],
    ['Pre-orders', 'The delivery day is fixed', 'Nobody: it is only news', 'The customer'],
    ['Clean-up jobs', 'It is time to check for unpaid orders', 'Orders and Laundry cancel them', 'The customer'],
  ];
  const fill = (i) => ({ color: i % 2 ? 'FFFFFF' : HEX.lt2 });
  const data = [['Who speaks', 'The news', 'Who acts on it', 'Who is told'].map((x) => ({ text: x, options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } } })),
    ...rows.map((r, i) => r.map((x, j) => ({ text: x, options: { bold: j === 0, color: j === 0 ? HEX.accent1 : HEX.dk1, fill: fill(i) } })))];
  s.addTable(data, { x: M, y: 1.35, w: W - 2 * M, colW: [1.6, 3.5, 3.75, 3.28], fontSize: 14, color: HEX.dk1, border: { type: 'none' }, margin: [3, 6, 3, 6], valign: 'middle', rowH: 0.58, objectName: 'events table' });
  s.addNotes('Event names in the code: order.created, laundry.created, payment.successful, payment.refunded, order.refund.failed, delivery.created / claimed / status.updated / failed / cancelled, laundry.status.updated, preorder.scheduled, jobs.run.');
}
{
  const s = slide();
  title(s, 'One food order, passing through every part');
  const y = image(s, '3-how-they-connect/03-order-across', { x: M, y: 1.25, w: W - 2 * M, h: 5.15 }, 'Nine steps of a food order across seven lanes: customer app, food, orders, payments, delivery, delivery app, notifications');
  caption(s, 'Each part does one job and hands over. None of them does the whole order alone.', y + 0.06);
  s.addNotes('Each row is one component and each box is a step. The order starts in the customer app, gets its prices from Food, becomes an order, is paid, becomes a delivery job, is carried by a partner and ends when the code matches. Notifications speaks at every step, not only at the end.');
}

// ════════════════════════════════════════════════════════════════════
sec('The data flow');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 4 · The data flow', { placeholder: 'title' });
  s.addText('Data flow diagrams (DFDs): what information goes in, what is done with it, and where it ends up', { placeholder: 'body' });
}
picture('How to read a data flow diagram', '4-data-flow/01-how-to-read', 'Key to the data flow diagrams: outside person, process, data store and data flow', 'We start with the whole system as one box, then open it up.', 'These diagrams use Gane–Sarson notation. The other common style (Yourdon) draws processes as circles; the meaning is the same.');
picture('Level 0: what goes in and out of Fastermall', '4-data-flow/02-level-0-context', 'Context diagram: the Fastermall system exchanges data with customers, delivery partners, vendors, laundry staff, admins, Paystack, Expo push and email, and Google', 'Eight outside people and services exchange data with the system.', 'This is the context diagram. It shows only the system boundary. File storage for photos belongs to the system, so it is not shown as an outside service here.');
picture('Level 1: the seven processes and their data', '4-data-flow/03-level-1-whole-system', 'Level 1 data flow diagram with seven processes and seven data stores', 'Processes never hand data straight to each other here: one saves it, the next one reads it.', 'Only the main flows are drawn. In the code, a process also gets a short notice on the event bus when there is something new to read; that is control, not data, so a DFD leaves it out. Stores: D1 People, D2 Catalogue and fees, D3 Orders, D4 Laundry orders, D5 Payments, D6 Deliveries and wallet, D7 Messages.');
picture('Level 2: ordering and paying', '4-data-flow/04-level-2-orders-and-payments', 'Level 2 data flow diagram of processes 3 and 4, from checking the basket to proving the payment', 'The price comes from our own records and the proof of payment from Paystack, never from the phone.', 'Process 3.1 checks that items are available and the delivery time is open. Process 4.3 checks the signature on the message from Paystack, then asks Paystack again, and compares the amount.');
picture('Level 2: delivering', '4-data-flow/05-level-2-delivery', 'Level 2 data flow diagram of process 5, from opening the job to paying the rider', 'Shown for food. For shop and laundry orders an admin takes the partner’s place, with no code.', 'The handover code is stored hashed and encrypted. Five wrong tries lock the job for five minutes. The rider gets a fixed earning for each completed delivery.');
picture('Level 2: laundry', '4-data-flow/06-level-2-laundry', 'Level 2 data flow diagram of process 6, from the booking to working out the money', 'The customer is told at every stage.', 'The commission percentage is copied onto the order when it is placed, so a later change does not affect old orders. Payment for laundry goes through process 4.');
{
  const s = slide();
  title(s, 'Following one piece of information');
  grid(s, [
    ['Information', 'Who gives it', 'Where it is kept', 'Who can see it'],
    ['Card and MoMo PIN', 'The customer, to Paystack', 'Never with us', 'Only Paystack'],
    ['Password', 'The person', 'Scrambled, in People', 'Nobody, not even an admin'],
    ['Delivery address', 'The customer', 'In People, and copied onto the order', 'The customer, admins, and who delivers it'],
    ['Phone number', 'The customer', 'In People', 'The customer, admins, and the rider while carrying the order'],
    ['6-digit code', 'The system makes it', 'Scrambled, with the delivery', 'Only the customer'],
    ['Rider’s documents', 'The rider', 'Private file storage', 'The rider and admins'],
    ['Rider’s stars and comment', 'The customer', 'With the delivery', 'Admins; the rider sees only an average'],
  ], [2.5, 2.6, 3.25, 3.78], { rowH: 0.6, name: 'information table' });
  s.addNotes('The address is copied onto the order so that editing the saved address later does not move an order that is already on its way. Riders see an average from 5 ratings on.');
}

// ════════════════════════════════════════════════════════════════════
sec('The journeys');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 5 · The journeys', { placeholder: 'title' });
  s.addText('The main journeys through the system, step by step', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'Journey 1: an order, from basket to doorstep');
  image(s, '5-journeys/01-order', { x: M, y: 1.25, w: W - 2 * M, h: 5.6 }, 'Seven steps of an order with side paths for unpaid orders, customer cancellation, and delivery windows');
  s.addNotes('The app only sends what was picked. The backend looks up real prices, adds the delivery fee (a vendor fee for food, a flat admin-set fee for marketplace), holds the stock, saves the delivery window the customer chose and makes a secret 6-digit handover code. Unpaid orders are cleaned up automatically every 5 minutes. A customer can cancel until preparation starts. The money is refunded automatically, except a commitment fee, which is kept when the customer cancels and returned when Fastermall does. A customer can have at most two unpaid orders.');
}
{
  const s = slide();
  title(s, 'Journey 2: a pre-order');
  image(s, '5-journeys/02-preorder', { x: M, y: 1.25, w: W - 2 * M, h: 5.45 }, 'Seven steps of a pre-order, from choosing to paying the price on delivery, with an example of two shirts');
  s.addNotes('A pre-order product is made after it is ordered, so it has no stock. The customer pays only the commitment fee to confirm it, within 48 hours. The delivery date is fixed when the fee is paid: 3 days later, at the time of day the customer chose, moved on if that day is closed. The price is paid by Mobile Money or card when it arrives. The fee depends on the weight class.');
}
{
  const s = slide();
  title(s, 'Journey 3: paying safely with Paystack');
  const y = image(s, '5-journeys/03-payment', { x: M, y: 1.25, w: W - 2 * M, h: 5.15 }, 'Sequence of a payment between the customer app, the backend and Paystack');
  caption(s, 'Cash was removed in November 2026. Only Mobile Money and card are accepted.', y + 0.08);
  s.addNotes('The key safety ideas: the amount always comes from the saved order, not from the phone; Paystack’s message is checked with a secret signature; the backend then asks Paystack directly to confirm; and the amount and currency must match exactly. A payment can only be marked paid once, so a delivery is never created twice.');
}
{
  const s = slide();
  title(s, 'Journey 4: a delivery job');
  image(s, '5-journeys/04-delivery', { x: M, y: 1.25, w: W - 2 * M, h: 5.6 }, 'Delivery job statuses, the handover code, who gets jobs, and how partners are paid');
  s.addNotes('Once payment is proven, a food job appears for delivery partners, and a marketplace or laundry job for admins. The first to claim it wins, which is done inside a database transaction so two partners can never both get it. The job can only move forward one step at a time. Delivery is only complete when the partner enters the customer’s 6-digit code. Each delivery adds a fixed earning to the partner’s wallet; partners request a cash-out, and an admin pays it and records the transfer reference. Cash-outs above GHS 200 need a second admin. For seven days the customer can rate the rider from 1 to 5; the rider sees an average from 5 ratings on.');
}
{
  const s = slide();
  title(s, 'Journey 5: a laundry order');
  image(s, '5-journeys/05-laundry', { x: M, y: 1.25, w: W - 2 * M, h: 5.6 }, 'The 13 laundry stages and how multiple laundries work');
  s.addNotes('Since 11 November 2026 the app supports many laundries. All earlier data was moved onto “Fastermall Laundry”. Customers pick an approved, open laundry. Staff are tied to one laundry and only see its orders. Fastermall keeps a commission on the washing price, and admins record payouts to each laundry. Collection and return happen between 5 and 8 PM.');
}
{
  const s = slide();
  title(s, 'Journey 6: a new delivery partner joins');
  const y = image(s, '5-journeys/06-new-partner', IMGBOX, 'Seven steps from application to going online');
  caption(s, 'Nobody at Fastermall ever handles the partner’s password.', y + 0.1);
  s.addNotes('Anyone can apply from the Delivery app. When an admin approves, an account is created and a one-time setup code is emailed, so nobody ever handles the partner’s password. Document checks can be made compulsory with one setting (PARTNER_REQUIRE_VERIFICATION). The partner carrying an order can see the customer’s phone number to call them.');
}
{
  const s = slide();
  title(s, 'Journey 7: a photo an admin uploads');
  const y = image(s, '5-journeys/07-photo-upload', IMGBOX, 'Six steps from upload to storage, and how much smaller a typical photo becomes');
  caption(s, 'Nothing changes for the person uploading. Customers get smaller, faster pictures.', y + 0.1);
  s.addNotes('Before this change, photos were stored exactly as uploaded, so a 3 MB phone photo was sent to every customer at 3 MB. Now the backend converts each upload: it checks it is a real picture, turns it upright, removes hidden data such as the GPS location where it was taken, shrinks it to at most 1600 pixels and saves it as WebP, a modern format about a third smaller than JPEG. Product photos also get a 400 pixel thumbnail for lists. Food photos are handled the same way.');
}
{
  const s = slide();
  title(s, 'Other journeys in brief');
  const cards = [
    ['Custom requests', 'A customer describes something special and adds photos. An admin sends a price. If the customer accepts, it becomes an order. To be switched off once ready-made pre-orders are in use.', HEX.accent2],
    ['Support tickets', 'Customer opens a ticket and can add messages. Admin replies; the customer is notified. Closed tickets refuse replies.', HEX.accent1],
    ['Promotions', 'Admins create scheduled pop-up offers with a button (product, category, vendor or web link) and can announce them by push, at most once every 12 hours.', HEX.accent4],
    ['FAQ and WhatsApp', 'Public list of questions by category. A WhatsApp contact number is set by admins and shown in the app as a link.', HEX.accent3],
  ];
  cards.forEach(([h, b, col], i) => card(s, M + (i % 2) * 6.15, 1.4 + Math.floor(i / 2) * 2.7, 5.95, 2.45, h, b, col, { bodySize: 15 }));
  s.addNotes('These smaller journeys follow the same pattern: the app asks, the backend checks the role and the rules, saves the change, and posts news so the right person gets a notification.');
}

// ════════════════════════════════════════════════════════════════════
sec('The business rules');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 6 · The business rules', { placeholder: 'title' });
  s.addText('How Fastermall sells, charges, delivers, refunds and pays people', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'Four ways to buy, side by side');
  grid(s, [
    ['', 'Product in stock', 'Pre-order', 'Food', 'Laundry'],
    ['Paid when ordering', 'Everything', 'Only the commitment fee', 'Everything', 'Everything'],
    ['Paid later', 'Nothing', 'The price, on delivery', 'Nothing', 'Nothing'],
    ['Delivery charge', 'One flat fee', 'The commitment fee', 'Set by each vendor', 'A pickup fee'],
    ['When it comes', 'The time you picked', '3 days after the fee is paid', 'Straight away', 'Collected one evening, back the next'],
    ['Who delivers', 'An admin', 'An admin', 'A delivery partner', 'An admin'],
    ['How it is finished', 'Admin marks it delivered', 'Admin, once the price is paid', 'The 6-digit code', 'Admin marks it delivered'],
  ], [2.1, 2.4, 2.65, 2.35, 2.63], { rowH: 0.68, name: 'four businesses' });
  s.addNotes('Source: BUSINESS_LOGIC.md in the project folder, which names the file where each rule lives. Products in stock can also be sold with a commitment fee when an admin turns that switch on; see the next slide.');
}
picture('How a product is sold', '6-business-rules/01-how-a-product-is-sold', 'Decision tree: in-stock products are paid in full or with a commitment fee; made-to-order products are pre-orders', 'A product is in stock or pre-order, never both. An admin decides.', 'Setting: marketplaceCommitmentEnabled, off by default. Running out of stock does not turn a product into a pre-order.');
{
  const s = slide();
  title(s, 'How a price is worked out');
  const items = [
    ['Product in stock', 'Price × how many, plus one flat delivery fee (GH₵ 5 unless an admin changes it). Every size and option costs the same.', HEX.accent3],
    ['Pre-order', 'Now: the commitment fee, GH₵ 15, 30 or 50 by weight, less any seasonal discount. On delivery: price × how many.', HEX.accent2],
    ['Food', 'Dishes, plus the options chosen, plus the delivery fee of that vendor. One order is from one vendor.', HEX.accent5],
    ['Laundry', 'Items from that laundry’s price list, plus a pickup fee (GH₵ 5 unless changed) when clothes are collected.', HEX.accent4],
  ];
  items.forEach(([h, t, col], i) => card(s, M + (i % 2) * 6.15, 1.4 + Math.floor(i / 2) * 2.25, 5.95, 2.05, h, t, col, { bodySize: 17, headSize: 20 }));
  s.addText('The backend always works out the price. The app only shows it.', { x: M, y: 6.05, w: W - 2 * M, h: 0.5, fontSize: 18, bold: true, color: C.text2, align: 'center', margin: 0, isTextBox: true });
  s.addNotes('All amounts are added up in whole pesewas, so nothing is lost in rounding. Fees are settings and can be changed by an admin.');
}
picture('The money, in worked examples', '6-business-rules/03-money-examples', 'Four worked examples: laundry commission, one commitment fee, a rider’s wallet and a food order', 'Example amounts. Fees, rider pay and commission are set by admins.', 'Laundry: commission applies only to outside laundries. Fastermall Laundry is our own service, so it has no commission. Rider: the wallet is earnings minus cash-outs that are waiting or paid. What a rider pays a restaurant out of pocket is paid back separately.');
{
  const s = slide();
  title(s, 'When will it arrive?');
  const head = (t, x, w) => s.addText(t, { x, y: 1.3, w, h: 0.42, fontSize: 19, bold: true, color: C.text2, margin: 0, isTextBox: true });
  head('Product in stock', M, 5.9); head('Laundry', 6.85, 5.9);
  grid(s, [['You order', 'Earliest delivery'], ['Before 9 AM', 'Today, 10–12'], ['9 AM to 2:59 PM', 'Today, 4–6 PM'], ['3 PM or later', 'Tomorrow, 10–12']], [2.9, 3.0], { y: 1.8, rowH: 0.5, size: 16, name: 'product times' });
  grid(s, [['You order', 'Collected', 'Returned'], ['Before 5 PM', 'Today, 5–8 PM', 'Tomorrow, 5–8 PM'], ['5 PM or later', 'Tomorrow, 5–8 PM', 'The day after, 5–8 PM']], [1.75, 1.95, 2.18], { x: 6.85, y: 1.8, rowH: 0.5, size: 16, name: 'laundry times' });
  card(s, M, 4.15, 3.9, 2.35, 'Choosing a time', 'The customer picks from the next six open times, and can later move to one of the two after it.', HEX.accent1, { bodySize: 16 });
  card(s, 4.72, 4.15, 3.9, 2.35, 'Pre-order', 'The third day after the fee is paid, morning or afternoon. If that day is closed, the next open day.', HEX.accent2, { bodySize: 16 });
  card(s, 8.83, 4.15, 3.9, 2.35, 'Closed or full', 'Admins can close days and limit how many orders each time takes. Those times are not offered.', HEX.accent5, { bodySize: 16 });
  s.addNotes('Food has no delivery time: it goes out straight away. The laundry cut-off hour is a setting. Closing a day does not move orders already booked on it. A full time does not block a pre-order.');
}
picture('The life of an order', '6-business-rules/02-life-of-an-order', 'Order states from waiting to delivered, and who can cancel at each point', 'Once an order is being prepared, only Fastermall can cancel it.', 'States in the code: PENDING, CONFIRMED, PREPARING, OUT_FOR_DELIVERY, DELIVERED, plus CANCELLED and REFUNDED. Laundry has its own 13 stages.');
{
  const s = slide();
  title(s, 'If an order is cancelled, who gets what back?');
  grid(s, [
    ['Order', 'The customer cancels', 'Fastermall cancels'],
    ['Product, paid in full', 'Everything is refunded', 'Everything is refunded'],
    ['Product with a commitment fee', 'The fee is kept; items already paid are refunded', 'Everything is refunded'],
    ['Pre-order', 'The fee is kept, even if delivery is late', 'Everything is refunded'],
    ['Food', 'Everything is refunded', 'Everything is refunded'],
    ['Not paid in time', 'Nothing was paid. The order is cancelled by itself', 'Not needed'],
  ], [3.5, 4.8, 3.83], { rowH: 0.62, size: 16, name: 'refund table' });
  s.addText([{ text: 'Why keep the fee? ', options: { bold: true } }, { text: 'It is the customer’s commitment: a promise to take the item.' }], { x: M, y: 5.35, w: W - 2 * M, h: 0.45, fontSize: 17, color: C.text1, margin: 0, isTextBox: true });
  s.addText([{ text: 'If a refund fails, ', options: { bold: true } }, { text: 'every admin is alerted and the payment stays on a “needs refund” list.' }], { x: M, y: 5.85, w: W - 2 * M, h: 0.45, fontSize: 17, color: C.text1, margin: 0, isTextBox: true });
  s.addNotes('The customer can cancel only until preparing starts. Refunds go back through Paystack.');
}
{
  const s = slide();
  title(s, 'Limits and timers');
  const stats = [
    ['30 min', 'to pay for an order', '2 hours if a payment was started', HEX.accent2],
    ['48 hours', 'to pay a pre-order fee', 'then the order is cancelled', HEX.accent2],
    ['2', 'unpaid orders at once', 'a third is refused until one is settled', HEX.accent5],
    ['3', 'food jobs per rider', 'unfinished, at the same time', HEX.accent4],
    ['5', 'wrong codes', 'then the job is locked for 5 minutes', HEX.accent4],
    ['7 days', 'to rate a rider', 'once for each delivery, 1 to 5 stars', HEX.accent6],
    ['GH₵ 10', 'smallest cash-out', 'the balance is locked while it is checked', HEX.accent3],
    ['GH₵ 200', 'needs a second admin', 'for any cash-out above it', HEX.accent3],
  ];
  stats.forEach(([n, l, d, col], i) => {
    const x = M + (i % 4) * 3.07, y = 1.4 + Math.floor(i / 4) * 2.6;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 2.92, h: 2.4, rectRadius: 0.1, fill: { color: HEX.lt2 }, line: { color: HEX.lt2 }, objectName: 'limit ' + l });
    s.addText(n, { x: x + 0.22, y: y + 0.2, w: 2.5, h: 0.85, fontSize: 36, bold: true, color: col, fontFace: THEME.headFontFace, margin: 0, isTextBox: true });
    s.addText(l, { x: x + 0.22, y: y + 1.05, w: 2.5, h: 0.4, fontSize: 17, bold: true, color: C.text1, margin: 0, isTextBox: true });
    s.addText(d, { x: x + 0.22, y: y + 1.45, w: 2.5, h: 0.75, fontSize: 15, color: '5B6B73', valign: 'top', margin: 0, isTextBox: true });
  });
  s.addNotes('These numbers stop stock being held by people who never pay, stop a rider taking on too much, and protect the money. Most are settings or environment values. For food, a paid order is what releases the job.');
}
{
  const s = slide();
  title(s, 'The rules of delivery and rider pay');
  const items = [
    ['Paid first', 'Nobody sees or takes a job until its order is paid.', HEX.accent2],
    ['One winner', 'If two people tap at the same moment, exactly one gets the job.', HEX.accent1],
    ['No code, no finish', 'Only the customer’s 6-digit code marks food as delivered.', HEX.accent5],
    ['Failed delivery', 'The rider can give a reason. Every admin is told, to refund or send it again.', HEX.accent6],
    ['Getting paid', 'A fixed amount for each delivery. An admin sends the money and records the transfer number.', HEX.accent3],
    ['Leaving', 'When a rider asks to delete their account, it goes 48 hours later. Money owed is paid out first.', HEX.accent4],
  ];
  items.forEach(([h, t, col], i) => card(s, M + (i % 3) * 4.1, 1.4 + Math.floor(i / 3) * 2.65, 3.85, 2.4, h, t, col, { bodySize: 17, headSize: 20 }));
  s.addNotes('Partners must be 18 or older, approved by an admin, and set their own password with an emailed code. When the documents switch is on, a partner also needs approved documents before going online.');
}
{
  const s = slide();
  title(s, 'What an admin can change without a programmer');
  grid(s, [
    ['Setting', 'Starts at', 'What it does'],
    ['Delivery fee for products', 'GH₵ 5', 'One flat fee for each order'],
    ['Commitment fee', '15 / 30 / 50', 'For normal, medium and heavy items, with an optional seasonal discount'],
    ['Commitment switch', 'Off', 'Products in stock: pay a fee now and the rest on delivery'],
    ['Closed days and order limit', 'None', 'Days with no deliveries, and the most orders each delivery time takes'],
    ['Laundry pickup fee and cut-off', 'GH₵ 5, 5 PM', 'Order before the cut-off to be collected the same evening'],
    ['Rider pay', 'GH₵ 15', 'For each completed delivery'],
    ['Rider documents needed', 'Off', 'Riders must have approved documents before they work'],
    ['Maintenance mode', 'Off', 'Stops new orders, with a message to customers'],
  ], [3.7, 1.9, 6.53], { rowH: 0.55, size: 15, name: 'settings table' });
  s.addNotes('The values shown are the starting values in the code; the live values may have been changed in the admin console. If the settings cannot be read, these starting values are used, so ordering never stops.');
}

// ════════════════════════════════════════════════════════════════════
sec('The data');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 7 · The data', { placeholder: 'title' });
  s.addText('ER diagrams in Chen notation: what we store, and how each record is linked to the others', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'Where information lives: 48 tables in 6 groups');
  const y = image(s, '7-er-diagrams/00-table-list', IMGBOX, 'The 48 database tables grouped into people, catalog, orders and payment, laundry, delivery and rider pay, talking and running');
  caption(s, 'A table is like a spreadsheet tab: one row per customer, order, payment, and so on.', y + 0.1);
  s.addNotes('All tables are defined in one file, prisma/schema.prisma. Changes to the structure are made with migrations: small, dated scripts in prisma/migrations that are applied in order. There are 57 so far.');
}
const DOT = 'Dotted boxes are explained on another slide. Names are in plain words; the exact ones are in prisma/schema.prisma. Tables: ';
er('How to read an ER diagram (Chen notation)', '7-er-diagrams/01-how-to-read', 'Key to Chen notation: entity, weak entity, relationship, identifying relationship, attribute, key, derived attribute, optional and required lines', 'Boxes are things, diamonds are links, ovals are facts.', 'ER means entity-relationship. Here a weak entity is one that cannot exist without its owner. Strictly, Chen weak entities have no key of their own; our tables also give them an id. A dotted box on a later slide is an entity whose details are on another slide. Only the main attributes are drawn.');
{
  const s = slide();
  title(s, 'Everything in one ER diagram');
  const y = image(s, '7-er-diagrams/02-everything', { x: 0.15, y: 1.1, w: W - 0.3, h: 5.45 }, 'The complete ER diagram: all 48 tables and every link between them, in Chen notation');
  caption(s, 'All 48 tables and every link between them. The next slide adds the attributes.', Math.min(y, 6.5), { h: 0.4 });
  s.addNotes('46 tables are drawn as entities and 2 as relationships that carry their own facts: product reviews and laundry reviews. A dotted box is the same entity drawn again to keep lines short. Every foreign key in prisma/schema.prisma is here; the script that draws this picture checks it. Three links are kept by the code instead of the database: food category to food vendor, application to staff member, and safe-retry key to staff member. Zoom in to read it, or open presentation/images/7-er-diagrams/02-everything.svg.');
}
{
  const s = slide();
  title(s, 'Everything, with the attributes');
  const y = image(s, '7-er-diagrams/03-everything-with-attributes', { x: 0.15, y: 1.1, w: W - 0.3, h: 5.45 }, 'The complete ER diagram with the main attributes of every entity');
  caption(s, 'Made for zooming in or printing large. The slides after this show it one area at a time.', Math.min(y, 6.5), { h: 0.4 });
  s.addNotes('The same diagram with the main attributes of each entity. To print it, use presentation/images/7-er-diagrams/03-everything-with-attributes.svg on A2 or larger: it stays sharp at any size.');
}
er('The main parts, up close', '7-er-diagrams/04-main-parts', 'Overview ER diagram linking customer, order, order line, product, menu item, laundry order, payment, delivery and delivery partner', 'Orders and laundry orders sit in the middle. Both are paid for and delivered the same way.', 'Only the main entities are shown, without attributes. An order line is for a product or a menu item. A payment or a delivery belongs to an order or to a laundry order, never to both. An order can have a second payment for money due on delivery; see the orders diagram.');
er('ER: people and logins', '7-er-diagrams/05-people', 'ER diagram of customer, address, phone, staff member, login session, safe-retry key and application', 'Customers and staff are separate. An approved application becomes a staff member.', DOT + 'User, Address, Device, StaffUser, StaffSession, IdempotencyKey, PartnerApplication. The links from application and safe-retry key to the staff member are kept by the code, not by a database foreign key.');
er('ER: products', '7-er-diagrams/06-products', 'ER diagram of product, category, shop, photo, old design and customer reviews', 'A review links a customer to a product, so the link itself carries stars and a comment.', DOT + 'Product, Category, MarketplaceVendor, ProductImage, ProductVariant, ProductReview. ProductReview is a table, drawn as a many-to-many relationship with attributes. Old designs (ProductVariant) come from before attributes existed.');
er('ER: the choices on a product', '7-er-diagrams/07-product-choices', 'ER diagram of product, attribute, option, size and photo', 'This is what makes a product “variable”.', DOT + 'ProductAttribute, ProductAttributeOption, ProductSize. An option may point at one of the product photos, so choosing Brown can show the brown one. An attribute belongs to one product; two products with a Color each have their own.');
er('ER: food', '7-er-diagrams/08-food', 'ER diagram of food category, food vendor, menu item, option group, option and staff member', 'An option group is a question, such as “Choose your protein”. Its options are the answers.', DOT + 'FoodCategory, FoodVendor, MenuItem, MenuItemOptionGroup, MenuItemOption. The category link is a list of ids on the vendor, kept by the code.');
er('ER: orders and payments', '7-er-diagrams/09-orders-and-payments', 'ER diagram of customer, order, order line, payment, product, menu item and size', 'An order has one payment at checkout, and a second when money is due on delivery.', DOT + 'Order, OrderItem, Payment. An order line is for a product or a menu item. The line keeps its own copy of the price and the chosen options, so later changes to the product do not change old orders. A payment can belong to a laundry order instead.');
er('ER: custom requests', '7-er-diagrams/10-custom-requests', 'ER diagram of customer, custom request, request photo, order, product and old design', 'A request becomes an order once the customer accepts the quote.', DOT + 'PreOrderRequest, PreOrderImage. Ready-made pre-orders do not use these tables: they are normal orders marked as pre-order.');
er('ER: laundry', '7-er-diagrams/11-laundry', 'ER diagram of laundry, laundry order, laundry line, price list item, laundry payout, customer and staff member', 'Each laundry has its own price list, staff, reviews and payouts.', DOT + 'LaundryVendor, LaundryOrder, LaundryItem, LaundryCatalogItem, LaundryVendorPayout, LaundryVendorReview (drawn as a relationship).');
er('ER: a delivery', '7-er-diagrams/12-delivery', 'ER diagram of delivery, order, laundry order, delivery partner, staff member, status step, rider rating and customer', 'A delivery is for an order or a laundry order, carried by a partner or accepted by an admin.', DOT + 'Delivery, DeliveryStatusEvent, RiderRating. One rating per delivery; it also records which rider and which customer.');
er('ER: a delivery partner’s account and money', '7-er-diagrams/13-partner-account', 'ER diagram of delivery partner, document, earning, cash-out and manual payout', 'The balance is worked out from the earnings, cash-outs and payouts.', DOT + 'DeliveryPartnerProfile, PartnerDocument, DriverEarning, PayoutRequest, PartnerPayout.');
er('ER: messages, help and settings', '7-er-diagrams/14-messages-and-help', 'ER diagram of notification, support ticket, ticket reply, customer and staff member, plus five stand-alone entities', 'A message or a ticket belongs either to a customer or to a staff member.', DOT + 'Notification, SupportTicket, SupportTicketReply, Promotion, Faq, LegalPage, PlatformSetting, AdminAuditLog. The admin log stores the id of the staff member but has no database link.');

// ════════════════════════════════════════════════════════════════════
sec('Safety');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 8 · Safety', { placeholder: 'title' });
  s.addText('How information is protected, and how new code goes live', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'Layers of protection');
  const y = image(s, '8-safety/01-security-layers', IMGBOX, 'Five protective layers around the data, plus extra safeguards');
  caption(s, 'Secrets (passwords, keys) live only in Render settings and a local .env file that Git ignores.', y + 0.1);
  s.addNotes('Security works like layers of an onion. Speed limits stop guessing. Login tokens prove identity, and staff sessions can be cut off instantly. Roles limit what each person can do. Strict form checks refuse unexpected data. Business rules make sure you only see your own things. Passwords and delivery codes are never stored in readable form. We checked the Git history: the real .env file with secrets has never been committed.');
}
{
  const s = slide();
  title(s, 'How new code goes live');
  const y = image(s, '8-safety/02-going-live', IMGBOX, 'Seven steps from writing code to a live smoke test');
  caption(s, 'Full checklist: DEPLOYMENT.md in the project folder.', y + 0.1);
  s.addNotes('The team works directly on the main branch. Before every release: back up the database, run the tests, then Render builds the code, applies database migrations, starts the server, and someone runs the quick checks listed in DEPLOYMENT.md.');
}

// ════════════════════════════════════════════════════════════════════
sec('Audit and next steps');
{
  const s = slide('SECTION_DARK');
  s.addText('Part 9 · Audit and next steps', { placeholder: 'title' });
  s.addText('A check of the code on 13 November 2026, then what is left to do as of 17 December 2026', { placeholder: 'body' });
}
{
  const s = slide();
  title(s, 'How the November audit was done');
  const steps = [
    ['Read the code', 'Entry point, all 18 modules at the time, login checks, payments, orders, delivery, shared tools'],
    ['Ran every test', '743 automatic tests in 52 files: all passed. Type check and build: no errors'],
    ['Scanned libraries', 'npm audit of the 3rd-party packages the server runs on'],
    ['Ran the migrations', 'All 40 on a throwaway database, empty and with older laundry data'],
    ['Compared docs to code', 'README, work log, APP_CHANGES and DEPLOYMENT against what the code does'],
    ['Checked for leaked secrets', 'Git history searched for the .env file: never committed'],
  ];
  steps.forEach(([h, b], i) => {
    const y = 1.35 + i * 0.86;
    s.addShape(pres.shapes.OVAL, { x: M, y: y + 0.08, w: 0.6, h: 0.6, fill: { color: HEX.accent1 }, line: { color: HEX.accent1 } });
    s.addText(String(i + 1), { x: M, y: y + 0.08, w: 0.6, h: 0.6, fontSize: 18, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    s.addText(h, { x: M + 0.85, y, w: 6.6, h: 0.4, fontSize: 18, bold: true, color: C.text2, margin: 0, isTextBox: true });
    s.addText(b, { x: M + 0.85, y: y + 0.38, w: 6.6, h: 0.4, fontSize: 14, color: C.text1, margin: 0, isTextBox: true });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 8.4, y: 1.4, w: 4.33, h: 4.95, rectRadius: 0.12, fill: { color: HEX.lt2 }, line: { color: HEX.lt2 }, objectName: 'tests panel' });
  s.addText('743 / 743', { x: 8.6, y: 2.0, w: 3.95, h: 1.1, fontSize: 50, bold: true, color: HEX.accent3, align: 'center', fontFace: THEME.headFontFace, margin: 0, isTextBox: true });
  s.addText('tests passed that day', { x: 8.6, y: 3.1, w: 3.95, h: 0.45, fontSize: 18, bold: true, color: C.text1, align: 'center', margin: 0, isTextBox: true });
  s.addText('Each test is a small program that checks one rule, for example “a customer cannot pay for someone else’s order”. There are now 1,212, all passing.', { x: 8.75, y: 3.75, w: 3.65, h: 1.8, fontSize: 14, color: '5B6B73', align: 'left', margin: 0, isTextBox: true, valign: 'top' });
  s.addNotes('Limits of this audit: it is a code review, not a penetration test. The live Render server and Paystack account were not touched. Migrations were run on a throwaway local Postgres, not on a copy of production data.');
}
{
  const s = slide();
  title(s, 'Scorecard on 13 November 2026');
  const y = image(s, '9-audit/01-scorecard', IMGBOX, 'Grades for nine areas: payments A, login A, tests A, structure A-, database B+, settings B, operations B, docs B, libraries C');
  caption(s, 'The one amber area is the age of the NestJS framework. That upgrade is still to do.', y + 0.1);
  s.addNotes('Grades as of 13 Nov 2026, after the audit fixes and the photo conversion were pushed. Before the fixes, settings, operations, database changes and documentation were B grades and third-party libraries a C. The one amber area left is the NestJS framework version, which needs a planned upgrade.');
}
{
  const s = slide();
  title(s, 'What the audit found done well');
  const items = [
    ['Money is handled carefully', 'Prices come from the server. Paystack messages are signature-checked and re-confirmed. Payments flip to paid only once.', HEX.accent3],
    ['Safe to retry', '“Idempotency keys” mean a dropped connection can be retried without creating a second order or cash-out.', HEX.accent1],
    ['Strong login protection', 'Lockout after 5 wrong passwords, rate limits, revocable staff sessions, scrambled passwords and codes.', HEX.accent4],
    ['Nothing gets lost', 'Stock is reserved atomically and given back on failure or expiry. Database changes were test-run.', HEX.accent2],
    ['Every admin action recorded', 'The audit log stores who changed what, with passwords and codes blanked out.', HEX.accent6],
    ['Thoroughly tested and documented', '743 tests at the time; detailed notes for the app teams and a deployment checklist.', HEX.accent5],
  ];
  items.forEach(([h, b, col], i) => card(s, M + (i % 3) * 4.1, 1.4 + Math.floor(i / 3) * 2.65, 3.85, 2.4, h, b, col, { bodySize: 14, headSize: 17 }));
  s.addNotes('These are the reasons the payments and login areas scored an A.');
}
{
  const s = slide();
  title(s, 'November findings, and what was done');
  const sev = { HIGH: HEX.accent5, MEDIUM: HEX.accent6, LOW: HEX.accent1 };
  const FIXED = HEX.accent3, PART = HEX.accent6, OPEN = '5B6B73';
  const rows = [
    ['HIGH', 'Outdated libraries', '16 known weaknesses in borrowed code (2 critical, 7 high)', 'Partly fixed: 11 left, none critical. Rest needs the NestJS upgrade', PART],
    ['MEDIUM', 'Failed refunds only logged', 'A refused automatic refund after a cancel told no admin', 'Fixed: every admin is alerted; \u201Cneeds refund\u201D list and count', FIXED],
    ['MEDIUM', 'Newest migrations untested', 'Three migrations had never run on a real database', 'Fixed: all 40 run on a test database, no drift', FIXED],
    ['MEDIUM', 'Payment timeout ignored', 'ORDER_PAYMENT_TIMEOUT_MINUTES was never read', 'Fixed: the setting now works (default 30 min)', FIXED],
    ['LOW', 'Unclear error for staff', 'Staff logins on customer routes got a vague server error', 'Fixed: a clear \u201Cnot allowed\u201D (403)', FIXED],
    ['LOW', 'Refund double-click', 'Two refunds at once could both reach Paystack', 'Fixed: the refund is locked before calling Paystack', FIXED],
    ['LOW', 'Timers inside the server', 'Clean-up jobs pause if the server sleeps', 'Kept by design; fine on a plan that doesn\u2019t sleep', OPEN],
    ['LOW', 'Out-of-date notes', 'README said modules were \u201Cstubbed\u201D; a leftover file', 'Fixed: README rewritten, file removed', FIXED],
  ];
  const hdr = ['Level', 'Finding', 'What it meant', 'Status'].map((t) => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: HEX.dk2 } } }));
  const data = [hdr, ...rows.map(([lv, f, m, st, stCol], i) => {
    const fill = { color: i % 2 ? 'FFFFFF' : HEX.lt2 };
    return [
      { text: lv, options: { bold: true, color: sev[lv], fill } },
      { text: f, options: { bold: true, fill } },
      { text: m, options: { fill } },
      { text: st, options: { bold: true, color: stCol, fill } },
    ];
  })];
  s.addTable(data, { x: M, y: 1.3, w: W - 2 * M, colW: [1.0, 2.45, 4.3, 4.38], fontSize: 12.5, color: HEX.dk1, border: { type: 'none' }, margin: [3, 6, 3, 6], valign: 'middle', rowH: 0.6, objectName: 'findings table' });
  s.addNotes('Fixed in commits 1ef6f5f (audit fixes) and 8972d9e (photos and migration check), 13 Nov 2026.\n1. npm audit fix and bcrypt 6: production audit 16 -> 11 (critical 2 -> 0, high 7 -> 5, moderate 7 -> 6). The rest sit in NestJS 10 packages (platform-express: body-parser, multer, qs; config: lodash; common: file-type).\n2. OrdersService.cancelByCustomer emits order.refund.failed; Notifications broadcasts REFUND_NEEDED to admins; GET /admin/payments?needsRefund=true; dashboard refundsNeeded.\n3. All 40 migrations applied to embedded Postgres, from empty and over pre-multivendor laundry data; prisma migrate diff reports no difference.\n4. configuration.ts orders.paymentTimeoutMinutes.\n5. CustomerGuard on orders, laundry orders and reviews, payments and pre-orders.\n6. PaymentsService.refund claims SUCCESSFUL -> REFUNDED first and reverts if Paystack refuses.\n7. setInterval sweeps in OrdersService and PresenceService left as they are.\n8. README rewritten; prisma/schema-additions.prisma deleted.');
}
{
  const s = slide();
  title(s, 'The library risk in detail');
  s.addChart(pres.charts.BAR, [
    { name: 'Before the fixes', labels: ['Critical', 'High', 'Moderate'], values: [2, 7, 7] },
    { name: 'After the fixes', labels: ['Critical', 'High', 'Moderate'], values: [0, 5, 6] },
  ], {
    x: M, y: 1.4, w: 6.2, h: 4.9, barDir: 'bar', chartColors: ['B8C7CC', HEX.accent5], barGapWidthPct: 60, catAxisOrientation: 'maxMin',
    showTitle: true, title: 'Known weaknesses by severity (npm audit, 13 Nov 2026)', titleFontSize: 14, titleColor: HEX.dk1, titleFontFace: '+mn-lt',
    showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 14, dataLabelColor: HEX.dk1, dataLabelFontFace: '+mn-lt',
    catAxisLabelColor: '5B6B73', valAxisLabelColor: '5B6B73', catAxisLabelFontSize: 14, valAxisLabelFontSize: 12, catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt',
    valGridLine: { color: 'DCE6E9', size: 0.75 }, catGridLine: { style: 'none' }, showLegend: true, legendPos: 'b', legendFontSize: 12, legendColor: '5B6B73', legendFontFace: '+mn-lt', valAxisMaxVal: 8, valAxisMajorUnit: 2,
    objectName: 'vulnerability chart',
  });
  card(s, 7.15, 1.4, 5.58, 2.3, 'Done on 13 Nov 2026', 'npm audit fix plus bcrypt 6 removed both critical issues and five others (proxy-addr, tar, nodemailer, brace-expansion and more). All tests still pass.', HEX.accent3, { bodySize: 14 });
  card(s, 7.15, 4.0, 5.58, 2.3, 'Still to plan', 'The 11 left sit inside the NestJS framework itself (v10). They go away with a major framework upgrade, which needs a day or two of testing against a running server.', HEX.accent5, { bodySize: 14 });
  s.addNotes('Borrowed code (libraries) is like ingredients from a supplier: when the supplier announces a recall, you swap the ingredient. Most of these weaknesses need unusual conditions to exploit, but critical and high ones should not be left for long.');
}

{
  const s = slide();
  title(s, 'What has changed since the audit');
  const items = [
    ['Variable products', 'An admin can give a product colours, materials or other choices, beside sizes with their own stock.', HEX.accent1],
    ['Ready-made pre-orders', 'A fee now and the price on delivery, arriving 3 days after the fee is paid.', HEX.accent2],
    ['Commitment fee', 'Marketplace orders can ask for a small fee now and the rest on delivery. Switched off for now.', HEX.accent6],
    ['Rider ratings', 'Customers rate the rider of a food order. Admins can remove unfair ratings.', HEX.accent4],
    ['Laundry money', 'Commission on each order, and a record of every payout to a laundry.', HEX.accent3],
    ['Safer clean-ups', 'Unpaid orders are cancelled on time, and one bad order cannot stop the rest.', HEX.accent5],
  ];
  items.forEach(([h, t, col], i) => card(s, M + (i % 3) * 4.1, 1.4 + Math.floor(i / 3) * 2.65, 3.85, 2.4, h, t, col, { bodySize: 15, headSize: 18 }));
  s.addNotes('All of this is live on the backend as of 17 December 2026. The customer app code is ready too, but phones only get it with a new build.');
}
{
  const s = slide();
  title(s, 'What is left to do');
  const steps = [
    ['New app builds', 'The code for product choices, pre-orders and rider ratings is finished. Phones get it only when new versions of both apps are built and released.', HEX.accent5],
    ['Then switch on', 'Set the minimum app version. Add choices and pre-orders to real products. Turn off custom requests. Decide on the commitment fee.', HEX.accent2],
    ['Upgrade', 'Move the NestJS framework to a newer version, with a day or two of testing.', HEX.accent6],
    ['Paused', 'Customer wallet, loyalty points, text messages, the Nsano payment service and two-step login.', HEX.accent1],
  ];
  steps.forEach(([h, t, col], i) => card(s, M + i * 3.07, 1.45, 2.85, 3.6, h, t, col, { num: i + 1, bodySize: 15, headSize: 17 }));
  s.addText('Order matters: older versions of the app cannot show choices or pre-orders, so the new version goes out first.', { x: M, y: 5.4, w: W - 2 * M, h: 0.5, fontSize: 16, italic: true, color: C.text2, margin: 0, isTextBox: true });
  s.addNotes('The backend and admin console changes are live. Until the new customer app is out: no options or pre-orders on real products, and keep custom requests (customPreOrdersEnabled) on. DEPLOYMENT.md holds the release checklist.');
}

// ════════════════════════════════════════════════════════════════════
sec('Reference');
{
  const s = slide();
  title(s, 'Glossary');
  const terms = [
    ['Backend', 'The program on a server that the apps talk to. The “kitchen”.'],
    ['API route', 'One specific request the apps may make, like “place an order”.'],
    ['Database / table', 'Where information is stored, organised like spreadsheet tabs.'],
    ['Migration', 'A dated script that changes the database structure safely.'],
    ['Module', 'A department of the code that owns one business area.'],
    ['JWT / token', 'A signed digital pass the app shows to prove who is asking.'],
    ['Webhook', 'A message Paystack sends to the backend when something happens.'],
    ['Idempotency key', 'A label that lets a request be safely retried without doubling it.'],
    ['Event bus', 'The internal announcement board departments use to share news.'],
    ['Rate limit', 'A cap on how many requests can be made per minute.'],
    ['ER diagram', 'A drawing of what is stored and how it is linked.'],
    ['Entity', 'A thing we keep records of, such as an order.'],
    ['Attribute', 'A fact about an entity, such as its price.'],
    ['DFD', 'Data flow diagram: what information moves where.'],
    ['Cardinality', 'How many: 1 to 1, 1 to many (N), many to many (M, N).'],
    ['Commitment fee', 'A small payment now; the goods are paid for on delivery.'],
  ];
  const mk = (ts) => ts.map(([a, b], i) => [
    { text: a, options: { bold: true, color: HEX.dk2, fill: { color: i % 2 ? 'FFFFFF' : HEX.lt2 } } },
    { text: b, options: { fill: { color: i % 2 ? 'FFFFFF' : HEX.lt2 } } },
  ]);
  const topt = { fontSize: 14, color: HEX.dk1, border: { type: 'none' }, margin: [4, 8, 4, 8], valign: 'middle', rowH: 0.66 };
  s.addTable(mk(terms.slice(0, 8)), { x: M, y: 1.35, w: 5.95, colW: [1.9, 4.05], ...topt, objectName: 'glossary 1' });
  s.addTable(mk(terms.slice(8)), { x: 6.78, y: 1.35, w: 5.95, colW: [1.9, 4.05], ...topt, objectName: 'glossary 2' });
}
{
  const s = slide('TITLE_DARK');
  s.addText('In one sentence', { placeholder: 'title' });
  s.addText('Many small parts, each with one job, share one database and tell each other the news, so an order can travel from a tap on a phone to a knock on the door.', { placeholder: 'body' });
  s.addText('All pictures are in presentation/images (PNG and SVG). Details for developers are in the speaker notes.', { x: M, y: 6.6, w: 12, h: 0.4, fontSize: 13, color: HEX.lt2, margin: 0, isTextBox: true });
}

(async () => {
  await pres.writeFile({ fileName: FILE });
  await applyTheme(FILE, THEME);
  console.log('wrote', FILE);
})().catch((e) => { console.error(e); process.exit(1); });
