// Childlike crayon scene drawn with the Kindergrimm sketch engine.
// Runs in the browser page; expects globals: Sketch, mulberry32, PAPER.
function drawChildScene(seed, sceneText) {
  const W = 900, H = 680;
  const s = new Sketch(W, H);
  s.boil(seed);
  const ctx = s.ctx;
  const paper = (c = PAPER) => { ctx.fillStyle = c; ctx.fillRect(0, 0, W, H); };
  paper();

  const INK = [40, 36, 32];
  const C = {
    red: [225, 66, 52], orange: [240, 140, 48], yellow: [250, 205, 70],
    green: [90, 170, 88], grass: [92, 168, 80], blue: [78, 130, 205],
    sky: [120, 166, 214], purple: [160, 110, 190], pink: [236, 128, 160],
    brown: [146, 100, 62], skin: [236, 196, 158], black: [42, 38, 34],
    gray: [150, 150, 150],
  };

  const rnd = mulberry32(seed >>> 0);
  const r = (a, b) => a + rnd() * (b - a);
  const pick = (arr) => arr[(rnd() * arr.length) | 0];
  const chance = (p) => rnd() < p;

  const pt = (x, y) => [x, y];
  const rectPts = (x, y, w, h) => {
    const j = () => r(0.6, 2.4);
    return [pt(x + j(), y + j()), pt(x + w + j(), y + j()), pt(x + w + j(), y + h + j()), pt(x + j(), y + h + j())];
  };
  const triPts = (a, b, c) => [pt(a[0] + r(-2, 2), a[1] + r(-2, 2)), pt(b[0] + r(-2, 2), b[1] + r(-2, 2)), pt(c[0] + r(-2, 2), c[1] + r(-2, 2))];
  const ovalPts = (cx, cy, rx, ry, n = 18, rot = 0) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const m = 1 + r(-0.06, 0.08);
      const x = Math.cos(t) * rx * m, y = Math.sin(t) * ry * m;
      out.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
    }
    return out;
  };
  const line = (a, b, w = 2.2) => s.broken([pt(a[0], a[1]), pt(b[0], b[1])], w, { over: 2 });
  const polyline = (pts, w = 2.2) => s.broken(pts.map((p) => pt(p[0], p[1])), w, { over: 2 });
  const crayon = (pts, col, alpha = 0.55, scribble = true) => {
    // colour goes outside the lines, like a five year old
    s.poly(pts, true);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha * 0.45})`;
    ctx.fill();
    s.chalkFill(s.offsetShape(pts, 1.08, r(-5, 5), r(-5, 5), 2.5), col, { alpha: alpha * 1.25, density: 1.3 });
    if (scribble) {
      s.setInk(col);
      s.scribbleFill(s.offsetShape(pts, 1.03, r(-3, 3), r(-3, 3)), r(7, 12), alpha * 1.15);
      s.setInk(null);
    }
    ctx.restore();
  };
  const outline = (pts, w = 2.4) => s.broken([...pts, pts[0]], w, { over: 2 });

  // paper grain -----------------------------------------------------
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(${r(150, 200) | 0},${r(140, 190) | 0},${r(110, 160) | 0},${r(0.02, 0.06)})`;
    ctx.fillRect(r(0, W), r(0, H), r(0.6, 2.2), r(0.6, 2.2));
  }

  const text = String(sceneText || "");
  const has = (re) => re.test(text);
  const people = [];
  if (has(/爸|父亲|爸爸/)) people.push({ who: "dad", scale: 1.15 });
  if (has(/妈|母亲|妈妈/)) people.push({ who: "mom", scale: 1.05 });
  if (/我(?!们)/.test(text) || has(/自己/)) people.push({ who: "me", scale: 0.88 });
  if (has(/鱼/)) people.fish = true;
  if (has(/太阳|日头/)) people.sun = true;
  if (has(/房子|家|屋/)) people.house = true;
  if (has(/树/)) people.tree = true;
  if (has(/花/)) people.flower = true;
  if (has(/草|地/)) people.grass = true;
  if (has(/云/)) people.cloud = true;
  if (has(/彩虹/)) people.rainbow = true;
  if (has(/雨/)) people.rain = true;
  if (has(/猫/)) people.cat = true;
  if (has(/狗/)) people.dog = true;
  if (has(/鸟/)) people.bird = true;
  if (has(/心|爱/)) people.heart = true;
  if (has(/星星|星/)) people.star = true;
  if (people.length === 0 && !people.sun && !people.house) {
    people.push({ who: "dad", scale: 1.1 });
    people.push({ who: "me", scale: 0.85 });
    people.sun = true;
    people.house = true;
  }

  const groundY = H * 0.74;

  // sky -------------------------------------------------------------
  if (people.rainbow) {
    const colors = [C.red, C.orange, C.yellow, C.green, C.blue, C.purple];
    colors.forEach((col, i) => {
      const rad = 250 - i * 22;
      const arc = [];
      for (let t = Math.PI * 1.05; t <= Math.PI * 1.95; t += 0.08) {
        arc.push([W * 0.5 + Math.cos(t) * rad, groundY - 60 + Math.sin(t) * rad * 0.65]);
      }
      s.stroke(arc, 9, { alpha: 0.5, over: 4 });
      s.setInk(col);
      s.stroke(arc, 8, { alpha: 0.45, over: 3 });
      s.setInk(INK);
    });
  }
  if (people.sun) {
    const cx = chance(0.5) ? r(90, 190) : r(W - 190, W - 90);
    const cy = r(80, 160);
    const rad = r(42, 58);
    const disc = ovalPts(cx, cy, rad, rad * 0.96);
    crayon(disc, C.yellow, 0.5);
    outline(disc, 3);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + r(-0.1, 0.1);
      const r0 = rad + 8, r1 = rad + r(20, 38);
      s.broken([[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0], [cx + Math.cos(a) * r1, cy + Math.sin(a) * r1]], 2.2, { over: 3 });
    }
    // face on the sun, because five year olds do that
    s.inkFill(ovalPts(cx - rad * 0.3, cy - rad * 0.1, 3.2, 4.2), 0.85);
    s.inkFill(ovalPts(cx + rad * 0.3, cy - rad * 0.1, 3.2, 4.2), 0.85);
    const smile = [];
    for (let t = 0.2; t <= Math.PI - 0.2; t += 0.15) smile.push([cx + Math.cos(t) * rad * 0.32, cy + 6 + Math.sin(t) * rad * 0.16]);
    s.sline(smile, 1.6, 0.9);
  }
  if (people.cloud) {
    const cx = r(W * 0.25, W * 0.75), cy = r(70, 140);
    const puffs = [[0, 0, 46], [-38, 10, 34], [40, 8, 36]];
    puffs.forEach(([dx, dy, rr]) => {
      const pts = ovalPts(cx + dx, cy + dy, rr, rr * 0.7);
      outline(pts, 2);
      s.poly(pts, true);
      ctx.fillStyle = "rgba(250,250,250,0.7)";
      ctx.fill();
    });
  }
  if (people.rain) {
    for (let i = 0; i < 26; i++) {
      const x = r(30, W - 30), y = r(40, groundY - 40);
      s.sline([[x, y], [x - 6, y + r(14, 26)]], 1.4, 0.5, "rgba(90,120,170,0.5)");
    }
  }
  if (people.star) {
    for (let i = 0; i < 7; i++) {
      const x = r(40, W - 40), y = r(40, groundY - 80);
      s.sline([[x - 6, y], [x + 6, y]], 1.6, 0.7);
      s.sline([[x, y - 6], [x, y + 6]], 1.6, 0.7);
    }
  }

  // ground ----------------------------------------------------------
  s.broken([[20, groundY + r(-3, 3)], [W - 20, groundY + r(-4, 4)]], 2.6, { over: 4 });
  if (people.grass) {
    for (let x = 30; x < W - 20; x += r(9, 16)) {
      s.sline([[x, groundY], [x + r(-5, 5), groundY - r(8, 20)]], 1.5, 0.55, "rgba(70,140,70,0.65)");
    }
  }

  // house -----------------------------------------------------------
  if (people.house) {
    const hw = r(150, 200), hh = hw * 0.72;
    const x = chance(0.5) ? r(50, W * 0.32) : r(W * 0.68 - hw, W - hw - 50);
    const y = groundY - hh;
    const body = rectPts(x, y, hw, hh);
    crayon(body, C.orange, 0.4);
    outline(body, 2.6);
    const roof = triPts([x - 16, y], [x + hw / 2, y - hh * 0.55], [x + hw + 16, y]);
    crayon(roof, C.red, 0.5);
    outline(roof, 2.6);
    const door = rectPts(x + hw * 0.68, y + hh * 0.45, hw * 0.22, hh * 0.55);
    crayon(door, C.brown, 0.6);
    outline(door, 2);
    const win = rectPts(x + hw * 0.18, y + hh * 0.2, hw * 0.24, hh * 0.24);
    s.poly(win, true);
    ctx.fillStyle = "rgba(140,180,220,0.55)";
    ctx.fill();
    outline(win, 2);
    s.sline([[win[0][0] + hw * 0.12, win[0][1]], [win[0][0] + hw * 0.12, win[2][1]]], 1.2, 0.7);
  }

  // tree ------------------------------------------------------------
  if (people.tree) {
    const tx = r(W * 0.55, W * 0.85), base = groundY;
    const trunk = rectPts(tx, base - 110, 22, 110);
    crayon(trunk, C.brown, 0.65);
    outline(trunk, 2);
    const crown = ovalPts(tx + 11, base - 140, r(56, 74), r(46, 60));
    crayon(crown, C.green, 0.45);
    outline(crown, 2.2);
  }

  // flowers ---------------------------------------------------------
  if (people.flower) {
    const n = 2 + ((rnd() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const fx = r(50, W - 50), fy = groundY + r(10, 40);
      s.sline([[fx, fy], [fx + r(-4, 4), fy - 44]], 1.8, 0.7, "rgba(70,140,70,0.8)");
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const petal = ovalPts(fx + Math.cos(a) * 9, fy - 44 + Math.sin(a) * 9, 7, 5);
        s.poly(petal, true);
        ctx.fillStyle = "rgba(230,120,150,0.55)";
        ctx.fill();
        outline(petal, 1.3);
      }
      s.inkFill(ovalPts(fx, fy - 44, 5, 5), 0.7);
    }
  }

  // people ----------------------------------------------------------
  const baseX = W * 0.5;
  const gap = 70;
  const startX = baseX - ((people.length - 1) * gap) / 2;
  const personPts = [];
  people.forEach((person, idx) => {
    const px = startX + idx * gap;
    const py = groundY + 6;
    const sc = person.scale;
    const headR = 34 * sc;
    const headCy = py - 128 * sc;
    // body
    const bodyTop = headCy + headR * 0.75;
    const bodyBot = py - 42 * sc;
    const body = [pt(px - 22 * sc, bodyTop), pt(px + 22 * sc, bodyTop), pt(px + 26 * sc, bodyBot), pt(px - 26 * sc, bodyBot)];
    crayon(body, person.who === "dad" ? C.blue : person.who === "mom" ? C.purple : C.pink, 0.5);
    outline(body, 2.4);
    // head
    const head = ovalPts(px, headCy, headR, headR * 1.02);
    crayon(head, C.skin, 0.35, false);
    outline(head, 2.4);
    // hair
    for (let i = 0; i < 16; i++) {
      const a = Math.PI + (i / 16) * Math.PI;
      s.sline([[px + Math.cos(a) * headR * 0.9, headCy + Math.sin(a) * headR * 0.9],
               [px + Math.cos(a) * headR * (1.12 + r(0, 0.12)), headCy + Math.sin(a) * headR * (1.1 + r(0, 0.1))]], 2.2, 0.8, "rgba(60,50,45,0.85)");
    }
    // face
    s.inkFill(ovalPts(px - headR * 0.32, headCy - 4 * sc, 3 * sc, 3.8 * sc), 0.9);
    s.inkFill(ovalPts(px + headR * 0.32, headCy - 4 * sc, 3 * sc, 3.8 * sc), 0.9);
    const smile = [];
    for (let t = 0.25; t <= Math.PI - 0.25; t += 0.16) smile.push([px + Math.cos(t) * headR * 0.34, headCy + 8 * sc + Math.sin(t) * headR * 0.18]);
    s.sline(smile, 1.8, 0.85);
    // arms and legs
    const armY = bodyTop + 18 * sc;
    s.broken([[px - 22 * sc, armY], [px - 46 * sc, armY + r(-6, 10)]], 2.4, { over: 2 });
    s.broken([[px + 22 * sc, armY], [px + 46 * sc, armY + r(-6, 10)]], 2.4, { over: 2 });
    s.broken([[px - 10 * sc, bodyBot], [px - 20 * sc, py]], 2.6, { over: 2 });
    s.broken([[px + 10 * sc, bodyBot], [px + 20 * sc, py]], 2.6, { over: 2 });
    personPts.push({ x: px, y: py, headCy, headR, sc });
  });
  // holding hands
  for (let i = 0; i + 1 < personPts.length; i++) {
    const a = personPts[i], b = personPts[i + 1];
    const ax = a.x + 46 * a.sc, ay = a.headCy + a.headR * 0.75 + 18 * a.sc + 8;
    const bx = b.x - 46 * b.sc, by = b.headCy + b.headR * 0.75 + 18 * b.sc + 8;
    s.broken([[ax, ay], [bx, by]], 2.2, { over: 2 });
  }

  // heart -----------------------------------------------------------
  if (people.heart) {
    const hx = personPts.length > 0 ? personPts[personPts.length - 1].x + 40 : W * 0.72;
    const hy = personPts.length > 0 ? personPts[0].headCy - 60 : 150;
    const hp = [];
    for (let t = 0; t <= Math.PI * 2; t += 0.12) {
      const x = 16 * Math.sin(t) ** 3;
      const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      hp.push([hx + x * 1.7, hy - y * 1.7]);
    }
    crayon(hp, C.red, 0.55);
    outline(hp, 2.2);
  }

  // fish (five year olds put them anywhere) -------------------------
  if (people.fish) {
    const n = 1 + ((rnd() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const fx = r(80, W - 120), fy = chance(0.5) ? r(120, groundY - 120) : r(groundY - 90, groundY - 20);
      const fw = r(34, 50);
      const body = ovalPts(fx, fy, fw, fw * 0.55);
      crayon(body, pick([C.blue, C.orange, C.green]), 0.45);
      outline(body, 2);
      const tail = triPts([fx + fw * 0.9, fy], [fx + fw * 1.45, fy - fw * 0.5], [fx + fw * 1.45, fy + fw * 0.5]);
      crayon(tail, pick([C.blue, C.orange]), 0.4);
      outline(tail, 1.8);
      s.inkFill(ovalPts(fx - fw * 0.45, fy - fw * 0.12, 2.8, 2.8), 0.9);
    }
  }

  // cat / dog -------------------------------------------------------
  if (people.cat || people.dog) {
    const cx = r(70, W * 0.3), cy = groundY;
    const sc = 0.9;
    const body = ovalPts(cx, cy - 34 * sc, 34 * sc, 26 * sc);
    crayon(body, people.cat ? C.gray : C.brown, 0.45);
    outline(body, 2);
    const head = ovalPts(cx, cy - 74 * sc, 24 * sc, 22 * sc);
    crayon(head, people.cat ? C.gray : C.brown, 0.45);
    outline(head, 2);
    // ears
    triangleEar(cx - 16, cy - 90, cx - 24, cy - 106, cx - 6, cy - 94);
    triangleEar(cx + 16, cy - 90, cx + 24, cy - 106, cx + 6, cy - 94);
    s.inkFill(ovalPts(cx - 8 * sc, cy - 76 * sc, 2.4, 2.6), 0.9);
    s.inkFill(ovalPts(cx + 8 * sc, cy - 76 * sc, 2.4, 2.6), 0.9);
    s.sline([[cx, cy - 70 * sc], [cx - 3, cy - 66 * sc]], 1.2, 0.8);
    s.sline([[cx, cy - 70 * sc], [cx + 3, cy - 66 * sc]], 1.2, 0.8);

    function triangleEar(x1, y1, x2, y2, x3, y3) {
      const pts = triPts([x1, y1], [x2, y2], [x3, y3]);
      crayon(pts, people.cat ? C.gray : C.brown, 0.5);
      outline(pts, 1.6);
    }
    if (people.cat) {
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          s.sline([[cx + side * 8, cy - 66 + k * 4], [cx + side * (26 + k * 2), cy - 70 + k * 5]], 1, 0.7);
        }
      }
    }
  }

  // birds -----------------------------------------------------------
  if (people.bird) {
    for (let i = 0; i < 3; i++) {
      const bx = r(100, W - 100), by = r(60, 200);
      const w = r(14, 22);
      s.sline([[bx - w, by], [bx, by - w * 0.5], [bx + w, by]], 2, 0.75);
    }
  }

  document.body.appendChild(s.canvas);
  s.canvas.style.width = W + "px";
  s.canvas.style.height = H + "px";
}
