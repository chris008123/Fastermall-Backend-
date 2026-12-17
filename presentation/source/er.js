// Draws the ER diagrams in Chen notation.
// Output: <out>/images/7-er-diagrams/*.svg and .png
// Every table in prisma/schema.prisma appears in exactly one detail diagram
// as its own, and may be repeated (plain, without attributes) in others; the
// check at the end fails when a table is missing.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const OUT = process.argv[2];
const SCHEMA = process.argv[3]; // prisma/schema.prisma, for the check
const IMG = path.join(OUT, 'images');
fs.mkdirSync(IMG, { recursive: true });

const INK = '#1D2B33', GREY = '#5B6B73';
const FILL = { entity: '#DCEFF2', entityLine: '#0B4F5C', rel: '#FDEBDC', relLine: '#E07B2A', attr: '#FFFFFF', attrLine: '#5B6B73', ref: '#FFFFFF' };
const FONT = 'Segoe UI, Arial, sans-serif';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${o.size || 19}" font-weight="${o.bold ? 700 : 400}" fill="${o.color || INK}" text-anchor="${o.anchor || 'middle'}" dominant-baseline="central"${o.underline ? ' text-decoration="underline"' : ''}${o.italic ? ' font-style="italic"' : ''}${o.halo ? ' stroke="#FFFFFF" stroke-width="7" paint-order="stroke" stroke-linejoin="round"' : ''}>${esc(s)}</text>`;

const jobs = [];
const covered = new Set();
const ATTRS = {}; // table -> its attributes, collected from the area diagrams

class Er {
  constructor(name, w, h) { Object.assign(this, { name, w, h, nodes: {}, ends: {}, segs: [], marks: [], under: '', lines: '', shapes: '', labels: '', top: h, bottom: 0 }); }

  // Remembers how far the drawing reaches, so save() can trim empty space.
  reach(y, half) { this.top = Math.min(this.top, y - half); this.bottom = Math.max(this.bottom, y + half); }

  // An entity. `table` is its Prisma model; `ref` marks one explained elsewhere.
  ent(id, label, x, y, o = {}) {
    const w = o.w || Math.max(130, label.length * 12.5 + 36), h = 54;
    this.nodes[id] = { x, y, w, h, kind: 'ent', table: o.table, ref: o.ref };
    this.reach(y, h / 2);
    if (o.table && !o.ref) covered.add(o.table);
    const fill = o.ref ? FILL.ref : FILL.entity, dash = o.ref ? ' stroke-dasharray="3 4"' : '';
    this.shapes += `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" fill="${fill}" stroke="${FILL.entityLine}" stroke-width="2.5"${dash}/>`;
    if (o.weak) this.shapes += `<rect x="${x - w / 2 + 6}" y="${y - h / 2 + 6}" width="${w - 12}" height="${h - 12}" fill="none" stroke="${FILL.entityLine}" stroke-width="2"/>`;
    this.shapes += text(x, y, label, { size: 21, bold: true });
    return this;
  }

  // A relationship.
  rel(id, label, x, y, o = {}) {
    const w = o.w || Math.max(120, label.length * 12 + 52), h = o.h || 72;
    this.nodes[id] = { x, y, w, h, kind: 'rel', table: o.table };
    this.reach(y, h / 2);
    if (o.table) covered.add(o.table);
    const d = (k) => `M${x - w / 2 + k * 1.6},${y} L${x},${y - h / 2 + k} L${x + w / 2 - k * 1.6},${y} L${x},${y + h / 2 - k} Z`;
    this.shapes += `<path d="${d(0)}" fill="${FILL.rel}" stroke="${FILL.relLine}" stroke-width="2.5"/>`;
    if (o.weak) this.shapes += `<path d="${d(7)}" fill="none" stroke="${FILL.relLine}" stroke-width="2"/>`;
    this.shapes += text(x, y, label, { size: 19 });
    return this;
  }

  // Where the line from node `a` towards (tx,ty) leaves the node.
  edge(a, tx, ty) {
    const dx = tx - a.x, dy = ty - a.y;
    const k = a.kind === 'rel' ? 1 / (Math.abs(dx) / (a.w / 2) + Math.abs(dy) / (a.h / 2)) : Math.min(a.w / 2 / (Math.abs(dx) || 1e-9), a.h / 2 / (Math.abs(dy) || 1e-9));
    return [a.x + dx * k, a.y + dy * k];
  }

  // entity — relationship, with "1", "N" or "M" at the entity. `total` draws
  // a double line: every one of them must take part.
  link(e, r, card, o = {}) {
    const a = this.nodes[e], b = this.nodes[r];
    if (!a || !b) throw new Error(`${this.name}: ${e} or ${r} is missing`);
    const [x1, y1] = this.edge(a, b.x, b.y), [x2, y2] = this.edge(b, a.x, a.y);
    (this.ends[r] = this.ends[r] || []).push(e);
    this.segs.push([x1, y1, x2, y2]);
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const ln = (k) => `<line x1="${x1 - uy * k}" y1="${y1 + ux * k}" x2="${x2 - uy * k}" y2="${y2 + ux * k}" stroke="${INK}" stroke-width="2"/>`;
    this.lines += o.total ? ln(3) + ln(-3) : ln(0);
    // Beside the line, moved along it until it is clear of the entity's box.
    let best = null;
    for (let at = 18; at < len && !best; at += 3) {
      for (const side of [o.side || 1, -(o.side || 1)]) {
        const x = x1 + ux * at + uy * 17 * side, y = y1 + uy * at - ux * 17 * side;
        if (!best && !this.marks.some(([p, q]) => Math.hypot(p - x, q - y) < 24) && (Math.abs(x - a.x) > a.w / 2 + 10 || Math.abs(y - a.y) > a.h / 2 + 12)) best = [x, y];
      }
    }
    const [lx, ly] = best || [x1 + ux * 18, y1 + uy * 18];
    this.marks.push([lx, ly]);
    this.labels += text(lx, ly, card, { size: 20, bold: true, color: '#B83227', halo: true });
    return this;
  }

  // Attributes of a node, in a row above/below it or a column beside it.
  // "*name" is the key (underlined), "~name" is worked out (dashed).
  attrs(id, side, names, o = {}) {
    const n = this.nodes[id], gap = 12, ry = 20;
    if (n.table) ATTRS[n.table] = (ATTRS[n.table] || []).concat(names);
    const list = names.map((raw) => {
      const key = raw.startsWith('*'), derived = raw.startsWith('~'), name = raw.replace(/^[*~]/, '');
      return { key, derived, name, rx: Math.max(38, name.length * 5.1 + 17) };
    });
    const draw = (a, x, y) => {
      this.reach(y, ry);
      this.lines += `<line x1="${n.x}" y1="${n.y}" x2="${x}" y2="${y}" stroke="${GREY}" stroke-width="1.5"/>`;
      this.shapes += `<ellipse cx="${x}" cy="${y}" rx="${a.rx}" ry="${ry}" fill="${FILL.attr}" stroke="${FILL.attrLine}" stroke-width="1.8"${a.derived ? ' stroke-dasharray="5 4"' : ''}/>` + text(x, y, a.name, { size: 20, underline: a.key });
    };
    if (side === 'top' || side === 'bottom') {
      const total = list.reduce((s, a) => s + 2 * a.rx, 0) + gap * (list.length - 1);
      let x = n.x + (o.shift || 0) - total / 2;
      const y = n.y + (side === 'top' ? -1 : 1) * (o.d || 92);
      for (const a of list) { draw(a, x + a.rx, y); x += 2 * a.rx + gap; }
    } else {
      const y0 = n.y + (o.shift || 0) - ((list.length - 1) * 48) / 2;
      list.forEach((a, i) => draw(a, n.x + (side === 'left' ? -1 : 1) * (n.w / 2 + (o.d || 40) + a.rx), y0 + i * 48));
    }
    return this;
  }

  note(x, y, s, o = {}) { this.reach(y, 14); this.labels += text(x, y, s, { size: 18, italic: true, color: GREY, ...o }); return this; }

  // Puts each entity's attributes around it, wherever they touch nothing.
  autoAttrs() {
    const boxes = Object.entries(this.nodes).map(([id, n]) => ({ id, x: n.x, y: n.y, w: n.w / 2, h: n.h / 2 }));
    this.marks.forEach(([x, y]) => boxes.push({ x, y, w: 11, h: 12 }));
    const spokes = [];
    let seed = 7; // fixed, so the picture is the same every time
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const cross = (a, b) => {
      const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
      const [p, q, r, s] = [[a[0], a[1]], [a[2], a[3]], [b[0], b[1]], [b[2], b[3]]];
      return o(p, q, r) !== o(p, q, s) && o(r, s, p) !== o(r, s, q);
    };
    const hits = (g, b) => { // does line g pass through box b?
      if (Math.abs(g[0] - b.x) < b.w && Math.abs(g[1] - b.y) < b.h) return true;
      const c = [[b.x - b.w, b.y - b.h], [b.x + b.w, b.y - b.h], [b.x + b.w, b.y + b.h], [b.x - b.w, b.y + b.h]];
      return c.some((p, i) => cross(g, [...p, ...c[(i + 1) % 4]]));
    };
    for (const [id, n] of Object.entries(this.nodes)) {
      if (!n.table || n.ref) continue;
      // Several tries in a different order; the one nearest its entity wins.
      let win = null;
      for (let go = 0; go < (win ? 25 : 600); go++) {
        const placed = []; let cost = 0;
        for (const raw of (ATTRS[n.table] || []).map((r, i) => [go ? rnd() : i, r]).sort((a, b) => a[0] - b[0]).map((q) => q[1])) {
          const name = raw.replace(/^[*~]/, ''), rx = Math.max(38, name.length * 5.1 + 17), ry = 20;
          let best = null;
          for (let gap = 34 + (go ? rnd() * rnd() * 380 : 0); gap < 560 && !best; gap += 10) {
            for (let a = 0; a < 360 && !best; a += 5) {
              const t = (go ? a + go * 37 : (a % 2 ? 1 : -1) * Math.ceil(a / 2) - 90) * Math.PI / 180;
              const x = n.x + Math.cos(t) * (n.w / 2 + gap + rx * Math.abs(Math.cos(t)) - 20 * Math.abs(Math.sin(t))), y = n.y + Math.sin(t) * (n.h / 2 + gap);
              const me = { x, y, w: rx + 7, h: ry + 6 };
              if (x - rx < 8 || x + rx > this.w - 8 || y - ry < 8 || y + ry > this.h - 8) continue;
              if ([...boxes, ...placed].some((b) => Math.abs(b.x - x) < b.w + me.w && Math.abs(b.y - y) < b.h + me.h)) continue;
              const spoke = [...this.edge(n, x, y), x, y];
              if ([...this.segs, ...spokes, ...placed.map((q) => q.spoke)].some((g) => hits(g, me) || cross(g, spoke))) continue;
              if ([...boxes, ...placed].some((b) => b.id !== id && hits(spoke, b))) continue;
              best = { x, y, w: rx, h: ry, spoke, raw };
              cost += gap;
            }
          }
          if (!best) { cost = Infinity; break; }
          placed.push(best);
        }
        if (cost < (win ? win.cost : Infinity)) win = { cost, placed };
      }
      if (!win) throw new Error(`no room for the attributes of ${n.table}`);
      for (const b of win.placed) { boxes.push(b); spokes.push(b.spoke); this.oval(n, b.x, b.y, b.raw); }
    }
  }
  oval(n, x, y, raw) {
    const name = raw.replace(/^[*~]/, ''), rx = Math.max(38, name.length * 5.1 + 17);
    this.reach(y, 20);
    this.lines += `<line x1="${n.x}" y1="${n.y}" x2="${x}" y2="${y}" stroke="${GREY}" stroke-width="1.5"/>`;
    this.shapes += `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="20" fill="${FILL.attr}" stroke="${FILL.attrLine}" stroke-width="1.8"${raw.startsWith('~') ? ' stroke-dasharray="5 4"' : ''}/>` + text(x, y, name, { size: 20, underline: raw.startsWith('*') });
  }

  save(density = 144) {
    const y0 = Math.max(0, Math.floor(this.top - 16)), h = Math.ceil(this.bottom + 16) - y0;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${h}" viewBox="0 ${y0} ${this.w} ${h}"><rect y="${y0}" width="${this.w}" height="${h}" fill="#FFFFFF"/>${this.under}${this.lines}${this.shapes}${this.labels}</svg>`;
    fs.mkdirSync(path.dirname(path.join(IMG, this.name)), { recursive: true });
    fs.writeFileSync(path.join(IMG, this.name + '.svg'), svg);
    jobs.push(sharp(Buffer.from(svg), { density }).png().toFile(path.join(IMG, this.name + '.png')));
  }
}

// ── 20 How to read Chen notation ──────────────────────────────────────
{
  const d = new Er('7-er-diagrams/01-how-to-read', 1600, 700);
  d.ent('e', 'Order', 150, 70).note(290, 70, 'Entity: a thing we keep records of', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.ent('w', 'Order line', 150, 170, { weak: true }).note(290, 170, 'Weak entity: cannot exist without its owner', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.rel('r', 'places', 150, 275).note(290, 275, 'Relationship: how two entities are linked', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.rel('i', 'contains', 150, 380, { weak: true }).note(290, 380, 'Identifying relationship: joins a weak entity to its owner', { anchor: 'start', italic: false, color: INK, size: 21 });
  const oval = (y, name, extra, meaning, u) => {
    d.shapes += `<ellipse cx="1000" cy="${y}" rx="66" ry="24" fill="#fff" stroke="${GREY}" stroke-width="2"${extra}/>` + text(1000, y, name, { size: 20, underline: u });
    d.note(1095, y, meaning, { anchor: 'start', italic: false, color: INK, size: 21 });
  };
  oval(70, 'price', '', 'Attribute: a fact about an entity');
  oval(155, 'id', '', 'Key attribute (underlined): unique', true);
  oval(240, 'rating', ' stroke-dasharray="5 4"', 'Derived: worked out from other records');
  d.lines += `<line x1="935" y1="310" x2="1065" y2="310" stroke="${INK}" stroke-width="2"/><line x1="935" y1="377" x2="1065" y2="377" stroke="${INK}" stroke-width="2"/><line x1="935" y1="383" x2="1065" y2="383" stroke="${INK}" stroke-width="2"/>`;
  d.note(1095, 310, 'One line: taking part is optional', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.note(1095, 380, 'Double line: every one must take part', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.reach(680, 10);
  d.under += `<rect x="30" y="455" width="1540" height="225" rx="18" fill="#F0F8F9" stroke="#1F7A8C" stroke-width="2"/>`;
  d.ent('c', 'Customer', 190, 570).rel('p', 'places', 480, 570).ent('o', 'Order', 770, 570).link('c', 'p', '1').link('o', 'p', 'N', { total: true, side: -1 });
  d.note(930, 530, 'Read it as: one customer places many orders (1 to N),', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.note(930, 564, 'and every order belongs to a customer (double line).', { anchor: 'start', italic: false, color: INK, size: 21 });
  d.note(930, 612, 'M and N on both sides means many to many.', { anchor: 'start', size: 20 });
  d.save();
}

// ── 21 Overview ───────────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/04-main-parts', 1600, 790);
  d.ent('shop', 'Shop', 1480, 60).ent('prod', 'Product', 1060, 60).ent('line', 'Order line', 620, 60, { weak: true }).ent('menu', 'Menu item', 250, 60).ent('fv', 'Food vendor', 120, 235);
  d.ent('cust', 'Customer', 120, 430).ent('order', 'Order', 620, 290).ent('lo', 'Laundry order', 620, 560).ent('li', 'Laundry line', 620, 750, { weak: true }).ent('lv', 'Laundry', 180, 700);
  d.ent('pay', 'Payment', 1000, 425).ent('del', 'Delivery', 1400, 425).ent('part', 'Delivery partner', 1400, 700);
  d.rel('sells', 'sells', 1275, 60).rel('of1', 'is for', 840, 60).rel('of2', 'is for', 430, 60).rel('cooks', 'cooks', 195, 148, { h: 62 }).rel('has', 'contains', 620, 175, { weak: true });
  d.rel('places', 'places', 370, 360).rel('books', 'books', 370, 495).rel('lhas', 'contains', 620, 655, { weak: true }).rel('washes', 'washes', 390, 630);
  d.rel('p1', 'paid by', 820, 350).rel('p2', 'paid by', 820, 500).rel('d1', 'sent as', 1080, 310).rel('d2', 'sent as', 1080, 545).rel('carries', 'carries', 1400, 560);
  d.link('shop', 'sells', '1', { side: -1 }).link('prod', 'sells', 'N').link('prod', 'of1', '1', { side: -1 }).link('line', 'of1', 'N').link('menu', 'of2', '1').link('line', 'of2', 'N', { side: -1 });
  d.link('fv', 'cooks', '1').link('menu', 'cooks', 'N', { total: true }).link('order', 'has', '1').link('line', 'has', 'N', { total: true, side: -1 });
  d.link('cust', 'places', '1').link('order', 'places', 'N', { total: true, side: -1 }).link('cust', 'books', '1', { side: -1 }).link('lo', 'books', 'N', { total: true });
  d.link('lo', 'lhas', '1', { side: -1 }).link('li', 'lhas', 'N', { total: true }).link('lv', 'washes', '1').link('lo', 'washes', 'N', { side: -1 });
  d.link('order', 'p1', '1', { side: -1 }).link('pay', 'p1', '1', { side: -1 }).link('lo', 'p2', '1').link('pay', 'p2', '1');
  d.link('order', 'd1', '1').link('del', 'd1', '1', { side: -1 }).link('lo', 'd2', '1', { side: -1 }).link('del', 'd2', '1');
  d.link('part', 'carries', '1').link('del', 'carries', 'N', { side: -1 });
  d.save();
}

// ── 22 People and logins ──────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/05-people', 1600, 740);
  d.ent('cust', 'Customer', 250, 250, { table: 'User' }).ent('dev', 'Phone', 640, 250, { table: 'Device' }).ent('staff', 'Staff member', 1010, 250, { table: 'StaffUser' }).ent('app', 'Application', 1430, 250, { table: 'PartnerApplication' });
  d.ent('addr', 'Address', 250, 560, { weak: true, table: 'Address' }).ent('ses', 'Login session', 830, 560, { weak: true, table: 'StaffSession' }).ent('idem', 'Safe-retry key', 1200, 560, { weak: true, table: 'IdempotencyKey' });
  d.rel('saves', 'saves', 250, 405, { weak: true }).rel('r1', 'uses', 455, 250).rel('r2', 'uses', 810, 250).rel('opens', 'opens', 915, 405, { weak: true }).rel('sends', 'sends', 1110, 405, { weak: true }).rel('bec', 'becomes', 1225, 250);
  d.link('cust', 'saves', '1').link('addr', 'saves', 'N', { total: true, side: -1 }).link('cust', 'r1', '1').link('dev', 'r1', 'N', { side: -1 }).link('staff', 'r2', '1', { side: -1 }).link('dev', 'r2', 'N');
  d.link('staff', 'opens', '1', { side: -1 }).link('ses', 'opens', 'N', { total: true }).link('staff', 'sends', '1').link('idem', 'sends', 'N', { total: true, side: -1 }).link('app', 'bec', '1', { side: -1 }).link('staff', 'bec', '1');
  d.attrs('cust', 'top', ['*id', 'name', 'email', 'phone']).attrs('dev', 'top', ['*token', 'platform']).attrs('staff', 'top', ['*id', 'name', 'email', 'role']).attrs('app', 'top', ['*id', 'name', 'status'], { shift: -20 });
  d.attrs('app', 'bottom', ['partner type', 'birth date'], { shift: 0 });
  d.attrs('addr', 'bottom', ['*id', 'label', 'hostel', 'room']).attrs('ses', 'bottom', ['*id', 'expires at', 'ended at'], { shift: -20 }).attrs('idem', 'bottom', ['*id', 'key', 'saved reply'], { shift: 20 });
  d.save();
}

// ── 23 Products ───────────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/06-products', 1600, 740);
  d.ent('prod', 'Product', 800, 270, { table: 'Product' }).ent('cat', 'Category', 190, 270, { table: 'Category' }).ent('shop', 'Shop', 1400, 270, { table: 'MarketplaceVendor' });
  d.ent('photo', 'Photo', 290, 570, { weak: true, table: 'ProductImage' }).ent('old', 'Old design', 800, 590, { weak: true, table: 'ProductVariant' }).ent('cust', 'Customer', 1440, 570, { ref: true });
  d.rel('groups', 'groups', 480, 270).rel('sells', 'sells', 1120, 270).rel('shows', 'shown in', 545, 420, { weak: true }).rel('had', 'had', 800, 435, { weak: true }).rel('rev', 'reviews', 1130, 430, { table: 'ProductReview' });
  d.link('cat', 'groups', '1').link('prod', 'groups', 'N', { side: -1 }).link('shop', 'sells', '1', { side: -1 }).link('prod', 'sells', 'N').link('prod', 'shows', '1', { side: -1 }).link('photo', 'shows', 'N', { total: true });
  d.link('prod', 'had', '1').link('old', 'had', 'N', { total: true, side: -1 }).link('prod', 'rev', 'N').link('cust', 'rev', 'M', { side: -1 });
  d.attrs('prod', 'top', ['*id', 'name', 'price', 'stock', 'weight class', 'pre-order?', '~rating']);
  d.attrs('cat', 'top', ['*id', 'name']).attrs('shop', 'top', ['*id', 'name', 'location'], { shift: 10 }).attrs('photo', 'bottom', ['*id', 'link', 'thumbnail', 'position']).attrs('old', 'bottom', ['*id', 'name', 'price change']);
  d.attrs('rev', 'bottom', ['stars', 'comment'], { d: 92, shift: -20 });
  d.save();
}

// ── 24 Product choices ────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/07-product-choices', 1600, 740);
  d.ent('prod', 'Product', 170, 370, { ref: true }).ent('att', 'Attribute', 760, 200, { weak: true, table: 'ProductAttribute' }).ent('opt', 'Option', 1300, 200, { weak: true, table: 'ProductAttributeOption' });
  d.ent('size', 'Size', 760, 400, { weak: true, table: 'ProductSize' }).ent('photo', 'Photo', 1300, 590, { ref: true, weak: true });
  d.rel('r1', 'is described by', 460, 285, { weak: true }).rel('r2', 'offers', 1030, 200, { weak: true }).rel('r3', 'comes in', 470, 385, { weak: true }).rel('r4', 'shown in', 735, 560, { weak: true }).rel('r5', 'pictured by', 1300, 395);
  d.link('prod', 'r1', '1').link('att', 'r1', 'N', { total: true, side: -1 }).link('att', 'r2', '1').link('opt', 'r2', 'N', { total: true, side: -1 }).link('prod', 'r3', '1').link('size', 'r3', 'N', { total: true });
  d.link('prod', 'r4', '1', { side: -1 }).link('photo', 'r4', 'N', { total: true }).link('opt', 'r5', 'N').link('photo', 'r5', '1', { side: -1 });
  d.attrs('att', 'top', ['*id', 'name', 'position']).attrs('opt', 'top', ['*id', 'label', 'switched on?']).attrs('size', 'right', ['*id', 'label', 'stock'], { shift: 0 });
  d.note(800, 685, 'Example: Attribute “Color” offers the options “Brown” and “Black”. Only sizes keep their own stock; every option costs the product’s price.');
  d.save();
}

// ── 25 Food ───────────────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/08-food', 1600, 740);
  d.ent('cat', 'Food category', 170, 240, { table: 'FoodCategory' }).ent('ven', 'Food vendor', 720, 240, { table: 'FoodVendor' }).ent('item', 'Menu item', 1320, 240, { table: 'MenuItem' });
  d.ent('staff', 'Staff member', 300, 560, { ref: true }).ent('group', 'Option group', 1320, 570, { weak: true, table: 'MenuItemOptionGroup' }).ent('opt', 'Option', 800, 570, { weak: true, table: 'MenuItemOption' });
  d.rel('r1', 'groups', 445, 240).rel('r2', 'cooks', 1030, 240).rel('r3', 'owns', 510, 400).rel('r4', 'is made with', 1320, 405, { weak: true }).rel('r5', 'offers', 1065, 570, { weak: true });
  d.link('cat', 'r1', 'M').link('ven', 'r1', 'N', { side: -1 }).link('ven', 'r2', '1').link('item', 'r2', 'N', { total: true, side: -1 }).link('staff', 'r3', '1').link('ven', 'r3', 'N', { side: -1 });
  d.link('item', 'r4', '1').link('group', 'r4', 'N', { total: true, side: -1 }).link('group', 'r5', '1', { side: -1 }).link('opt', 'r5', 'N', { total: true });
  d.attrs('cat', 'top', ['*id', 'name', 'icon'], { shift: 10 }).attrs('ven', 'top', ['*id', 'name', 'delivery fee', 'open?', 'rating']).attrs('item', 'top', ['*id', 'name', 'price', 'available?'], { shift: -10 });
  d.attrs('group', 'bottom', ['*id', 'name', 'min picks', 'max picks'], { shift: -10 }).attrs('opt', 'bottom', ['*id', 'name', 'price', 'max quantity'], { shift: -60 });
  d.save();
}

// ── 26 Orders and payments ────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/09-orders-and-payments', 1600, 740);
  d.ent('cust', 'Customer', 150, 270, { ref: true }).ent('order', 'Order', 700, 270, { table: 'Order' }).ent('pay', 'Payment', 1340, 270, { table: 'Payment' });
  d.ent('line', 'Order line', 700, 570, { weak: true, table: 'OrderItem' }).ent('prod', 'Product', 190, 570, { ref: true }).ent('menu', 'Menu item', 1220, 570, { ref: true }).ent('size', 'Size', 1180, 450, { ref: true, weak: true });
  d.rel('r1', 'places', 420, 270).rel('r2', 'paid now by', 1030, 205).rel('r3', 'paid later by', 1030, 340).rel('r4', 'contains', 700, 420, { weak: true }).rel('r5', 'is for', 440, 570).rel('r6', 'is for', 960, 570).rel('r7', 'in', 950, 480, { h: 58, w: 90 });
  d.link('cust', 'r1', '1').link('order', 'r1', 'N', { total: true, side: -1 }).link('order', 'r2', '1').link('pay', 'r2', '1', { side: -1 }).link('order', 'r3', '1', { side: -1 }).link('pay', 'r3', '1');
  d.link('order', 'r4', '1').link('line', 'r4', 'N', { total: true, side: -1 }).link('prod', 'r5', '1').link('line', 'r5', 'N', { side: -1 }).link('menu', 'r6', '1', { side: -1 }).link('line', 'r6', 'N', { side: -1 }).link('line', 'r7', 'N').link('size', 'r7', '1', { side: -1 });
  d.attrs('order', 'top', ['*id', 'type', 'status', 'total', 'delivery fee', 'delivery window', 'pre-order?'], { shift: -20, d: 150 });
  d.attrs('pay', 'top', ['*id', 'amount', 'method', 'status']).attrs('pay', 'bottom', ['reference', 'paid at']);
  d.attrs('line', 'bottom', ['*id', 'quantity', 'unit price', 'chosen options']);
  d.save();
}

// ── 27 Custom requests ────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/10-custom-requests', 1600, 700);
  d.ent('cust', 'Customer', 150, 260, { ref: true }).ent('req', 'Custom request', 760, 260, { table: 'PreOrderRequest' }).ent('order', 'Order', 1420, 260, { ref: true });
  d.ent('prod', 'Product', 220, 530, { ref: true }).ent('photo', 'Request photo', 760, 560, { weak: true, table: 'PreOrderImage' }).ent('old', 'Old design', 1330, 530, { ref: true, weak: true });
  d.rel('r1', 'asks for', 430, 260).rel('r2', 'becomes', 1120, 260).rel('r3', 'is based on', 480, 400).rel('r4', 'shows', 760, 415, { weak: true }).rel('r5', 'is based on', 1055, 400);
  d.link('cust', 'r1', '1').link('req', 'r1', 'N', { total: true, side: -1 }).link('req', 'r2', '1').link('order', 'r2', '1', { side: -1 }).link('prod', 'r3', '1').link('req', 'r3', 'N', { side: -1 });
  d.link('req', 'r4', '1').link('photo', 'r4', 'N', { total: true, side: -1 }).link('old', 'r5', '1', { side: -1 }).link('req', 'r5', 'N');
  d.attrs('req', 'top', ['*id', 'description', 'quantity', 'status', 'quoted price', 'fee', 'weight class']);
  d.attrs('photo', 'bottom', ['*id', 'file', 'size']);
  d.save();
}

// ── 28 Laundry ────────────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/11-laundry', 1600, 760);
  d.ent('cust', 'Customer', 830, 60, { ref: true }).ent('ven', 'Laundry', 430, 290, { table: 'LaundryVendor' }).ent('order', 'Laundry order', 1230, 290, { table: 'LaundryOrder' });
  d.ent('cat', 'Price list item', 430, 610, { table: 'LaundryCatalogItem' }).ent('line', 'Laundry line', 1230, 610, { weak: true, table: 'LaundryItem' }).ent('pout', 'Laundry payout', 830, 450, { table: 'LaundryVendorPayout' }).ent('staff', 'Staff member', 130, 60, { ref: true });
  d.rel('rev', 'reviews', 625, 170, { table: 'LaundryVendorReview' }).rel('books', 'books', 1035, 170).rel('gets', 'washes', 830, 290).rel('lists', 'lists', 430, 450).rel('has', 'contains', 1230, 450, { weak: true }).rel('priced', 'priced from', 830, 610).rel('paid', 'is paid', 620, 375, { h: 62 }).rel('works', 'works at', 260, 160);
  d.link('cust', 'rev', 'M').link('ven', 'rev', 'N', { side: 1 }).link('cust', 'books', '1').link('order', 'books', 'N', { total: true, side: -1 }).link('ven', 'gets', '1').link('order', 'gets', 'N', { side: -1 });
  d.link('ven', 'lists', '1').link('cat', 'lists', 'N', { total: true, side: -1 }).link('order', 'has', '1').link('line', 'has', 'N', { total: true, side: -1 }).link('cat', 'priced', '1').link('line', 'priced', 'N', { side: -1 });
  d.link('ven', 'paid', '1', { side: -1 }).link('pout', 'paid', 'N', { total: true }).link('staff', 'works', 'N').link('ven', 'works', '1', { side: 1 });
  d.attrs('ven', 'left', ['*id', 'name', 'status', 'commission %', '~rating'], { shift: 55, d: 70 }).attrs('order', 'right', ['*id', 'status', 'total', 'pickup time', 'return time', 'commission']);
  d.attrs('cat', 'bottom', ['*id', 'name', 'unit price']).attrs('line', 'bottom', ['*id', 'description', 'quantity', 'tag code']).attrs('pout', 'right', ['*id', 'amount'], { d: 26 }).attrs('rev', 'top', ['stars', 'comment'], { d: 100, shift: -60 });
  d.save();
}

// ── 29 Delivery ───────────────────────────────────────────────────────
{
  const d = new Er('7-er-diagrams/12-delivery', 1600, 760);
  d.ent('order', 'Order', 150, 190, { ref: true }).ent('lo', 'Laundry order', 150, 470, { ref: true }).ent('del', 'Delivery', 720, 330, { table: 'Delivery' });
  d.ent('part', 'Delivery partner', 1390, 330, { ref: true }).ent('staff', 'Staff member', 1390, 100, { ref: true }).ent('ev', 'Status step', 470, 640, { weak: true, table: 'DeliveryStatusEvent' });
  d.ent('rate', 'Rider rating', 980, 640, { table: 'RiderRating' }).ent('cust', 'Customer', 1480, 640, { ref: true });
  d.rel('r1', 'sent as', 420, 260).rel('r2', 'sent as', 420, 400).rel('r3', 'carries', 1070, 330).rel('r4', 'accepts', 1070, 205).rel('r5', 'logs', 590, 490, { weak: true }).rel('r6', 'rated by', 845, 490).rel('r7', 'receives', 1200, 490).rel('r8', 'gives', 1240, 640);
  d.link('order', 'r1', '1').link('del', 'r1', '1', { side: -1 }).link('lo', 'r2', '1', { side: -1 }).link('del', 'r2', '1').link('part', 'r3', '1', { side: -1 }).link('del', 'r3', 'N').link('staff', 'r4', '1', { side: -1 }).link('del', 'r4', 'N');
  d.link('del', 'r5', '1', { side: -1 }).link('ev', 'r5', 'N', { total: true }).link('del', 'r6', '1').link('rate', 'r6', '1', { total: true, side: -1 }).link('part', 'r7', '1').link('rate', 'r7', 'N', { total: true, side: 1 }).link('cust', 'r8', '1', { side: -1 }).link('rate', 'r8', 'N', { total: true });
  d.attrs('del', 'top', ['*id', 'status', 'handover code', 'why it failed', 'paid to vendor'], { d: 190, shift: -60 });
  d.attrs('ev', 'bottom', ['*id', 'status', 'time']).attrs('rate', 'bottom', ['*id', 'stars', 'comment', 'removed?']);
  d.save();
}

// ── 30 Delivery partner's account and money ───────────────────────────
{
  const d = new Er('7-er-diagrams/13-partner-account', 1600, 760);
  d.ent('staff', 'Staff member', 150, 330, { ref: true }).ent('part', 'Delivery partner', 640, 330, { table: 'DeliveryPartnerProfile' });
  d.ent('doc', 'Document', 1180, 90, { table: 'PartnerDocument' }).ent('earn', 'Earning', 1180, 270, { table: 'DriverEarning' }).ent('cash', 'Cash-out', 1180, 450, { table: 'PayoutRequest' }).ent('hand', 'Manual payout', 1180, 650, { table: 'PartnerPayout' });
  d.rel('r1', 'works as', 385, 330).rel('r2', 'uploads', 900, 180).rel('r3', 'earns', 930, 298).rel('r4', 'requests', 930, 395).rel('r5', 'receives', 900, 520);
  d.link('staff', 'r1', '1').link('part', 'r1', '1', { total: true, side: -1 });
  for (const [e, r, s] of [['doc', 'r2', 1], ['earn', 'r3', 1], ['cash', 'r4', -1], ['hand', 'r5', -1]]) d.link('part', r, '1', { side: s }).link(e, r, 'N', { total: true, side: -s });
  d.attrs('part', 'top', ['*id', 'type', 'online?', 'plate'], { shift: -30, d: 120 }).attrs('part', 'bottom', ['payout number', '~balance', '~rating'], { shift: -50, d: 120 });
  d.attrs('doc', 'right', ['*id', 'type', 'status'], { shift: -5 }).attrs('earn', 'right', ['*id', 'amount', 'note']).attrs('cash', 'right', ['*id', 'amount', 'status', 'transfer ref']).attrs('hand', 'right', ['*id', 'amount', 'method']);
  d.save();
}

// ── 31 Messages, help and running the platform ────────────────────────
{
  const d = new Er('7-er-diagrams/14-messages-and-help', 1600, 760);
  d.ent('cust', 'Customer', 130, 380, { ref: true }).ent('staff', 'Staff member', 1010, 380, { ref: true });
  d.ent('note', 'Notification', 560, 170, { table: 'Notification' }).ent('reply', 'Ticket reply', 560, 395, { weak: true, table: 'SupportTicketReply' }).ent('tick', 'Support ticket', 560, 610, { table: 'SupportTicket' });
  d.ent('del', 'Delivery', 130, 640, { ref: true }).rel('r7', 'about', 330, 625);
  d.link('del', 'r7', '1').link('tick', 'r7', 'N', { side: -1 });
  d.rel('r1', 'receives', 330, 270).rel('r2', 'receives', 800, 270).rel('r3', 'opens', 330, 500).rel('r4', 'opens', 810, 500).rel('r5', 'has', 560, 505, { weak: true, h: 62 }).rel('r6', 'writes', 785, 390);
  d.link('cust', 'r1', '1').link('note', 'r1', 'N', { side: 1 }).link('staff', 'r2', '1', { side: -1 }).link('note', 'r2', 'N', { side: -1 }).link('cust', 'r3', '1', { side: -1 }).link('tick', 'r3', 'N', { side: -1 });
  d.link('staff', 'r4', '1').link('tick', 'r4', 'N').link('tick', 'r5', '1').link('reply', 'r5', 'N', { total: true, side: -1 }).link('staff', 'r6', '1').link('reply', 'r6', 'N', { side: -1 });
  d.attrs('note', 'top', ['*id', 'title', 'type', 'read?']).attrs('tick', 'bottom', ['*id', 'subject', 'message', 'status']).attrs('reply', 'left', ['message'], { d: 24 });
  d.reach(735, 4);
  d.under += `<rect x="1150" y="20" width="435" height="715" rx="18" fill="none" stroke="#9FB3BA" stroke-width="2" stroke-dasharray="8 6"/>`;
  d.note(1367, 50, 'Stand-alone: linked to nothing else', { size: 19 });
  [['promo', 'Promotion', 'Promotion', ['*id', 'title']], ['faq', 'FAQ', 'Faq', ['*id', 'question']], ['legal', 'Legal page', 'LegalPage', ['*slug', 'version']], ['set', 'Setting', 'PlatformSetting', ['*key', 'value']], ['log', 'Admin log', 'AdminAuditLog', ['*id', 'action']]].forEach(([id, l, t, a], i) => {
    d.ent(id, l, 1260, 130 + i * 132, { table: t, w: 165 }).attrs(id, 'right', a, { d: 46 });
  });
  d.save();
}

// ── The full diagram: every table and every link ──────────────────────
// `k` spreads the same layout out; with attributes it needs more room.
function full(name, k, withAttrs) {
  const d = new Er(name, 3400 * k, 1760 * k);
  const E = (id, label, x, y, table, o = {}) => d.ent(id, label, x * k, y * k, { table, ...o });
  const R = (id, label, x, y, o = {}) => d.rel(id, label, x * k, y * k, o);
  const L = (r, one, c1, many, c2, o = {}) => d.link(one, r, c1, { total: o.t1, side: 1 }).link(many, r, c2, { total: o.t2, side: -1 });
  const W = { weak: true }, REF = { ref: true }, T = { t2: true };

  // products
  E('prod', 'Product', 620, 480, 'Product'); E('att', 'Attribute', 590, 90, 'ProductAttribute', W); E('opt', 'Option', 130, 90, 'ProductAttributeOption', W);
  E('photo', 'Photo', 130, 350, 'ProductImage', W); E('cat', 'Category', 130, 500, 'Category'); E('shop', 'Shop', 130, 640, 'MarketplaceVendor');
  E('size', 'Size', 970, 760, 'ProductSize', W); E('old', 'Old design', 520, 800, 'ProductVariant', W);
  R('r1', 'described by', 605, 280, W); L('r1', 'prod', '1', 'att', 'N', T); R('r2', 'offers', 360, 90, W); L('r2', 'att', '1', 'opt', 'N', T);
  R('r3', 'pictured by', 130, 220); L('r3', 'photo', '1', 'opt', 'N'); R('r4', 'shown in', 375, 395, W); L('r4', 'prod', '1', 'photo', 'N', T);
  R('r5', 'groups', 375, 492); L('r5', 'cat', '1', 'prod', 'N'); R('r6', 'sells', 375, 590); L('r6', 'shop', '1', 'prod', 'N');
  R('r7', 'had', 570, 640, W); L('r7', 'prod', '1', 'old', 'N', T); R('r8', 'comes in', 830, 640, W); L('r8', 'prod', '1', 'size', 'N', T);
  // customer, order, payment
  E('cust', 'Customer', 1300, 330, 'User'); E('addr', 'Address', 1050, 90, 'Address', W); E('line', 'Order line', 1310, 760, 'OrderItem', W); E('order', 'Order', 1750, 760, 'Order'); E('pay', 'Payment', 2130, 965, 'Payment');
  R('rev', 'reviews', 960, 400, { table: 'ProductReview' }); L('rev', 'cust', 'M', 'prod', 'N');
  R('c1', 'saves', 1180, 210, W); L('c1', 'cust', '1', 'addr', 'N', T); R('c2', 'places', 1540, 560); L('c2', 'cust', '1', 'order', 'N', T);
  R('o1', 'contains', 1535, 760, W); L('o1', 'order', '1', 'line', 'N', T); R('o2', 'is for', 980, 570); L('o2', 'prod', '1', 'line', 'N'); R('o3', 'in', 1120, 760, { w: 90, h: 58 }); L('o3', 'size', '1', 'line', 'N');
  R('p1', 'paid now by', 1980, 845); L('p1', 'order', '1', 'pay', '1'); R('p2', 'paid later by', 1860, 955); L('p2', 'order', '1', 'pay', '1');
  // custom requests
  E('req', 'Custom request', 1050, 1000, 'PreOrderRequest'); E('rph', 'Request photo', 560, 1080, 'PreOrderImage', W); E('custA', 'Customer', 1050, 1230, 'User', REF);
  R('q1', 'based on', 790, 790); L('q1', 'prod', '1', 'req', 'N'); R('q2', 'based on', 770, 915); L('q2', 'old', '1', 'req', 'N'); R('q3', 'shows', 810, 1045, W); L('q3', 'req', '1', 'rph', 'N', T);
  R('q4', 'asks for', 1050, 1115); L('q4', 'custA', '1', 'req', 'N', T); R('q5', 'becomes', 1490, 890); L('q5', 'req', '1', 'order', '1');
  // food
  E('menu', 'Menu item', 1350, 1240, 'MenuItem'); E('grp', 'Option group', 1350, 1480, 'MenuItemOptionGroup', W); E('mopt', 'Menu option', 1350, 1700, 'MenuItemOption', W);
  E('fv', 'Food vendor', 880, 1480, 'FoodVendor'); E('fc', 'Food category', 400, 1480, 'FoodCategory'); E('staffA', 'Staff member', 880, 1700, 'StaffUser', REF);
  R('f1', 'is for', 1330, 1010); L('f1', 'menu', '1', 'line', 'N'); R('f2', 'made with', 1350, 1360, W); L('f2', 'menu', '1', 'grp', 'N', T); R('f3', 'offers', 1350, 1592, W); L('f3', 'grp', '1', 'mopt', 'N', T);
  R('f4', 'cooks', 1120, 1365); L('f4', 'fv', '1', 'menu', 'N', T); R('f5', 'groups', 640, 1480); L('f5', 'fc', 'M', 'fv', 'N'); R('f6', 'owns', 880, 1592); L('f6', 'staffA', '1', 'fv', 'N');
  // laundry
  E('lo', 'Laundry order', 2050, 1300, 'LaundryOrder'); E('custB', 'Customer', 1640, 1130, 'User', REF); E('li', 'Laundry line', 1640, 1440, 'LaundryItem', W); E('ci', 'Price list item', 1740, 1700, 'LaundryCatalogItem');
  E('lv', 'Laundry', 2250, 1600, 'LaundryVendor'); E('lp', 'Laundry payout', 2730, 1480, 'LaundryVendorPayout'); E('staffB', 'Staff member', 2730, 1595, 'StaffUser', REF); E('custC', 'Customer', 2730, 1710, 'User', REF);
  R('l1', 'books', 1830, 1210); L('l1', 'custB', '1', 'lo', 'N', T); R('l2', 'contains', 1840, 1370, W); L('l2', 'lo', '1', 'li', 'N', T); R('l3', 'priced from', 1680, 1570); L('l3', 'ci', '1', 'li', 'N');
  R('l4', 'lists', 2010, 1655); L('l4', 'lv', '1', 'ci', 'N', T); R('l5', 'washes', 2150, 1450); L('l5', 'lv', '1', 'lo', 'N'); R('l6', 'is paid', 2480, 1500, { h: 62 }); L('l6', 'lv', '1', 'lp', 'N', T);
  R('l7', 'works at', 2480, 1597, { h: 62 }); L('l7', 'lv', '1', 'staffB', 'N'); R('l8', 'reviews', 2480, 1694, { table: 'LaundryVendorReview', h: 62 }); L('l8', 'custC', 'M', 'lv', 'N'); R('l9', 'paid by', 2095, 1130); L('l9', 'lo', '1', 'pay', '1');
  // staff, phones, messages, help
  E('staff', 'Staff member', 2250, 300, 'StaffUser'); E('note', 'Notification', 1780, 90, 'Notification'); E('dev', 'Phone', 1780, 230, 'Device'); E('tick', 'Support ticket', 1780, 400, 'SupportTicket'); E('rep', 'Ticket reply', 2060, 565, 'SupportTicketReply', W);
  E('ses', 'Login session', 2250, 70, 'StaffSession', W); E('idem', 'Safe-retry key', 2680, 90, 'IdempotencyKey', W); E('app', 'Application', 2740, 270, 'PartnerApplication');
  R('s1', 'receives', 1540, 170); L('s1', 'cust', '1', 'note', 'N'); R('s2', 'receives', 2010, 160); L('s2', 'staff', '1', 'note', 'N'); R('s3', 'uses', 1540, 270); L('s3', 'cust', '1', 'dev', 'N'); R('s4', 'uses', 2010, 258); L('s4', 'staff', '1', 'dev', 'N');
  R('s5', 'opens', 1540, 375); L('s5', 'cust', '1', 'tick', 'N'); R('s6', 'opens', 2010, 355); L('s6', 'staff', '1', 'tick', 'N'); R('s7', 'has', 1915, 490, W); L('s7', 'tick', '1', 'rep', 'N', T); R('s8', 'writes', 2160, 445); L('s8', 'staff', '1', 'rep', 'N');
  R('s9', 'opens', 2250, 185, W); L('s9', 'staff', '1', 'ses', 'N', T); R('s10', 'sends', 2470, 170, W); L('s10', 'staff', '1', 'idem', 'N', T); R('s11', 'becomes', 2490, 285); L('s11', 'app', '1', 'staff', '1');
  // delivery and the rider
  E('del', 'Delivery', 2250, 710, 'Delivery'); E('part', 'Delivery partner', 2850, 680, 'DeliveryPartnerProfile'); E('ev', 'Status step', 2480, 1130, 'DeliveryStatusEvent', W); E('rate', 'Rider rating', 2720, 1010, 'RiderRating'); E('custD', 'Customer', 3180, 1010, 'User', REF);
  E('doc', 'Document', 3280, 470, 'PartnerDocument'); E('earn', 'Earning', 3280, 610, 'DriverEarning'); E('cash', 'Cash-out', 3280, 750, 'PayoutRequest'); E('hand', 'Manual payout', 3270, 880, 'PartnerPayout');
  R('d1', 'sent as', 2000, 730); L('d1', 'order', '1', 'del', '1'); R('d2', 'sent as', 2290, 1040); L('d2', 'lo', '1', 'del', '1'); R('d3', 'about', 1840, 600); L('d3', 'del', '1', 'tick', 'N'); R('d4', 'accepts', 2350, 505); L('d4', 'staff', '1', 'del', 'N');
  R('d5', 'carries', 2560, 695); L('d5', 'part', '1', 'del', 'N'); R('d6', 'logs', 2410, 930, W); L('d6', 'del', '1', 'ev', 'N', T); R('d7', 'rated by', 2570, 850); L('d7', 'del', '1', 'rate', '1', T); R('d8', 'receives', 2810, 845); L('d8', 'part', '1', 'rate', 'N', T); R('d9', 'gives', 2960, 1010); L('d9', 'custD', '1', 'rate', 'N', T);
  R('w1', 'works as', 2610, 460); L('w1', 'staff', '1', 'part', '1', T); R('w2', 'uploads', 3090, 555); L('w2', 'part', '1', 'doc', 'N', T); R('w3', 'earns', 3090, 648); L('w3', 'part', '1', 'earn', 'N', T); R('w4', 'requests', 3090, 738); L('w4', 'part', '1', 'cash', 'N', T); R('w5', 'receives', 3080, 830); L('w5', 'part', '1', 'hand', 'N', T);
  // linked to nothing
  d.reach(1750 * k, 4); d.reach(40 * k, 4);
  d.under += `<rect x="${2930 * k}" y="${1130 * k}" width="${450 * k}" height="${610 * k}" rx="18" fill="none" stroke="#9FB3BA" stroke-width="2" stroke-dasharray="8 6"/>`;
  d.note(3155 * k, 1160 * k, 'Stand-alone: linked to nothing', { size: 22 });
  E('promo', 'Promotion', 3045, 1270, 'Promotion'); E('faq', 'FAQ', 3270, 1270, 'Faq'); E('legal', 'Legal page', 3045, 1440, 'LegalPage'); E('set', 'Setting', 3270, 1440, 'PlatformSetting'); E('log', 'Admin log', 3155, 1610, 'AdminAuditLog');
  d.note(60 * k, 1660 * k, 'Dotted box: the same entity as the one', { anchor: 'start', size: 22 }).note(60 * k, 1660 * k + 32, 'with that name, drawn again to keep lines short.', { anchor: 'start', size: 22 });
  if (withAttrs) d.autoAttrs();
  d.save(withAttrs ? 72 : 110);
  return d;
}

// Every link in the database must be in the full diagram, and nothing more
// than the links kept by the code instead of the database.
function checkLinks(d, schema) {
  const want = {}, have = {}, key = (a, b) => [a, b].sort().join(' – ');
  for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    for (const f of m[2].matchAll(/^\s+\w+\s+(\w+)\??\s+@relation\([^)]*fields:/gm)) want[key(m[1], f[1])] = (want[key(m[1], f[1])] || 0) + 1;
  }
  for (const [r, ends] of Object.entries(d.ends)) {
    const t = d.nodes[r].table, tables = ends.map((e) => d.nodes[e].table);
    for (const p of t ? tables.map((x) => key(t, x)) : [key(...tables)]) have[p] = (have[p] || 0) + 1;
  }
  const missing = Object.keys(want).filter((p) => (have[p] || 0) < want[p]);
  const byCode = Object.keys(have).filter((p) => (want[p] || 0) < have[p]);
  if (missing.length) { console.error('Links missing from the full ER diagram:', missing); process.exit(1); }
  console.log(`all ${Object.values(want).reduce((a, b) => a + b, 0)} database links are in the full diagram; kept by the code only: ${byCode.join(', ')}`);
}
{
  const d = full('7-er-diagrams/02-everything', 1, false);
  full('7-er-diagrams/03-everything-with-attributes', 2, true);
  if (SCHEMA) checkLinks(d, fs.readFileSync(SCHEMA, 'utf8'));
}

if (SCHEMA) {
  const models = [...fs.readFileSync(SCHEMA, 'utf8').matchAll(/^model (\w+)/gm)].map((m) => m[1]);
  const missing = models.filter((m) => !covered.has(m)), extra = [...covered].filter((m) => !models.includes(m));
  if (missing.length || extra.length) { console.error('ER diagrams do not match the schema. Missing:', missing, 'Unknown:', extra); process.exit(1); }
  console.log(`all ${models.length} tables are in the ER diagrams`);
}
Promise.all(jobs).then(() => console.log('ER images:', jobs.length)).catch((e) => { console.error(e); process.exit(1); });
