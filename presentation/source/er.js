// Draws the ER diagrams in Chen notation.
// Output: <out>/images/NN-er-*.svg and .png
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

class Er {
  constructor(name, w, h) { Object.assign(this, { name, w, h, nodes: {}, under: '', lines: '', shapes: '', labels: '', top: h, bottom: 0 }); }

  // Remembers how far the drawing reaches, so save() can trim empty space.
  reach(y, half) { this.top = Math.min(this.top, y - half); this.bottom = Math.max(this.bottom, y + half); }

  // An entity. `table` is its Prisma model; `ref` marks one explained elsewhere.
  ent(id, label, x, y, o = {}) {
    const w = o.w || Math.max(130, label.length * 12.5 + 36), h = 54;
    this.nodes[id] = { x, y, w, h, kind: 'ent' };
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
    this.nodes[id] = { x, y, w, h, kind: 'rel' };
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
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const ln = (k) => `<line x1="${x1 - uy * k}" y1="${y1 + ux * k}" x2="${x2 - uy * k}" y2="${y2 + ux * k}" stroke="${INK}" stroke-width="2"/>`;
    this.lines += o.total ? ln(3) + ln(-3) : ln(0);
    // Beside the line, moved along it until it is clear of the entity's box.
    let best = null;
    for (let at = 18; at < len && !best; at += 3) {
      for (const side of [o.side || 1, -(o.side || 1)]) {
        const x = x1 + ux * at + uy * 17 * side, y = y1 + uy * at - ux * 17 * side;
        if (!best && (Math.abs(x - a.x) > a.w / 2 + 10 || Math.abs(y - a.y) > a.h / 2 + 12)) best = [x, y];
      }
    }
    const [lx, ly] = best || [x1 + ux * 18, y1 + uy * 18];
    this.labels += text(lx, ly, card, { size: 20, bold: true, color: '#B83227', halo: true });
    return this;
  }

  // Attributes of a node, in a row above/below it or a column beside it.
  // "*name" is the key (underlined), "~name" is worked out (dashed).
  attrs(id, side, names, o = {}) {
    const n = this.nodes[id], gap = 12, ry = 20;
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

  save() {
    const y0 = Math.max(0, Math.floor(this.top - 16)), h = Math.ceil(this.bottom + 16) - y0;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${h}" viewBox="0 ${y0} ${this.w} ${h}"><rect y="${y0}" width="${this.w}" height="${h}" fill="#FFFFFF"/>${this.under}${this.lines}${this.shapes}${this.labels}</svg>`;
    fs.writeFileSync(path.join(IMG, this.name + '.svg'), svg);
    jobs.push(sharp(Buffer.from(svg), { density: 144 }).png().toFile(path.join(IMG, this.name + '.png')));
  }
}

// ── 20 How to read Chen notation ──────────────────────────────────────
{
  const d = new Er('20-er-notation', 1600, 700);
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
  const d = new Er('21-er-overview', 1600, 790);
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
  const d = new Er('22-er-people', 1600, 740);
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
  const d = new Er('23-er-products', 1600, 740);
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
  const d = new Er('24-er-choices', 1600, 740);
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
  const d = new Er('25-er-food', 1600, 740);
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
  const d = new Er('26-er-orders', 1600, 740);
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
  const d = new Er('27-er-requests', 1600, 700);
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
  const d = new Er('28-er-laundry', 1600, 760);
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
  const d = new Er('29-er-delivery', 1600, 760);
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
  const d = new Er('30-er-partner', 1600, 760);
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
  const d = new Er('31-er-support', 1600, 760);
  d.ent('cust', 'Customer', 130, 380, { ref: true }).ent('staff', 'Staff member', 1010, 380, { ref: true });
  d.ent('note', 'Notification', 560, 170, { table: 'Notification' }).ent('reply', 'Ticket reply', 560, 395, { weak: true, table: 'SupportTicketReply' }).ent('tick', 'Support ticket', 560, 610, { table: 'SupportTicket' });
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

if (SCHEMA) {
  const models = [...fs.readFileSync(SCHEMA, 'utf8').matchAll(/^model (\w+)/gm)].map((m) => m[1]);
  const missing = models.filter((m) => !covered.has(m)), extra = [...covered].filter((m) => !models.includes(m));
  if (missing.length || extra.length) { console.error('ER diagrams do not match the schema. Missing:', missing, 'Unknown:', extra); process.exit(1); }
  console.log(`all ${models.length} tables are in the ER diagrams`);
}
Promise.all(jobs).then(() => console.log('ER images:', jobs.length)).catch((e) => { console.error(e); process.exit(1); });
