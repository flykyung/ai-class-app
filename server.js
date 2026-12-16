// 2026. 찾아가는 탐구력 강화캠프(과학, 환경) — 실시간 수업 서버 (메모리 저장, 수업 끝나면 사라짐)
const http = require('http');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { WebSocketServer } = require('ws');
const C = require('./content');

const PIN = process.env.TEACHER_PIN || '1234';
const PORT = process.env.PORT || 3000;
const ROOM_TTL = 12 * 60 * 60 * 1000;

const app = express();
const server = http.createServer(app);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/teacher', (_q, s) => s.sendFile(path.join(__dirname, 'public', 'teacher.html')));
// 수업 슬라이드: 정답·교사 메모가 들어 있어 교사 PIN이 맞을 때만 보여 줌
app.get('/slides', (req, res) => {
  if (String(req.query.pin || '') !== PIN) return res.status(403).send('교사 비밀번호가 필요해요.');
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'slides', 'deck.html'));
});

const rooms = new Map();

function newCode() {
  let c;
  do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(c));
  return c;
}
function uid() { return Math.random().toString(36).slice(2, 10); }
function clip(s, n) { return String(s == null ? '' : s).trim().slice(0, n); }

function makeRoom() {
  return {
    code: newCode(), created: Date.now(), phase: 'lobby', timerEnd: null, locked: false,
    students: new Map(), groups: new Map(), clients: new Set(),
    bet: { round: -1, status: 'idle', answers: [{}, {}, {}] },
    items: new Map(), voting: { comment: false, rule: false },
    present: { current: null, done: [], speaker: '' }, finalRules: [], fb: new Map(), _t: null
  };
}

// ---------- 보기 만들기 ----------
function leaderboard(room, n) {
  return [...room.students.values()]
    .sort((a, b) => b.chips - a.chips || a.name.localeCompare(b.name, 'ko'))
    .slice(0, n).map(s => ({ name: s.name, chips: s.chips }));
}
function distribution(room, r) {
  const R = C.rounds[r];
  const d = R.statements.map(() => ({ count: 0, chips: 0, c3: 0 }));
  let total = 0, c3wrong = 0;
  for (const a of Object.values(room.bet.answers[r] || {})) {
    d[a.choice].count++; d[a.choice].chips += a.chips; total++;
    if (a.chips === C.maxBet) { d[a.choice].c3++; if (a.choice !== R.answer) c3wrong++; }
  }
  const tags = C.tags.map(() => 0);
  for (const a of Object.values(room.bet.answers[r] || {})) (a.tags || []).forEach(i => { tags[i]++; });
  return { d, total, c3wrong, tags };
}
function betView(room, st) {
  const b = room.bet, r = b.round;
  if (r < 0) return { round: -1, total: C.rounds.length };
  const R = C.rounds[r];
  const v = { round: r, total: C.rounds.length, status: b.status, title: R.title, statements: b.status === 'story' ? [] : R.statements, commentRound: r === C.commentRound };
  if (st) {
    const m = b.answers[r][st.sid];
    if (m) v.mine = { choice: m.choice, chips: m.chips, tags: m.tags || [], result: m.result || null };
    const it = room.items.get('c-' + st.sid);
    if (it) v.myComment = it.text;
  }
  if (b.status === 'revealed') {
    v.answer = R.answer; v.explain = R.explain; v.top = leaderboard(room, 5); v.dist = distribution(room, r);
  }
  return v;
}
function qTypeOf(g, sid) {
  const i = g.members.indexOf(sid);
  return C.qTypes[i % C.qTypes.length];
}
function groupView(room, g) {
  const card = C.cards.find(c => c.id === g.id);
  return {
    id: g.id, title: card.title, topic: card.topic,
    members: g.members.map(sid => {
      const t = qTypeOf(g, sid);
      const i = g.members.indexOf(sid);
      // 3명 모둠: 마지막 사람이 D(근거 요구형)도 함께 맡음
      const extra = (g.members.length === 3 && i === 2) ? C.qTypes[3] : null;
      return { name: room.students.get(sid).name, type: t.key, typeName: extra ? t.name + ' + ' + extra.name : t.name };
    }),
    question: g.question, claims: g.claims, hasPhoto: !!g.photo, photoAt: g.photoAt, rule: g.rule
  };
}
function itemsFor(room, kind, st) {
  const mine = kind === 'comment' ? st.sid : st.groupId;
  const list = [...room.items.values()].filter(i => i.kind === kind && !i.hidden);
  const used = list.filter(i => i.hearts.has(st.sid)).length;
  return {
    used,
    list: list.map(i => ({ id: i.id, text: i.text, own: i.owner === mine, hearted: i.hearts.has(st.sid) }))
  };
}
function fbTally(room, gid) {
  const m = room.fb.get(gid) || new Map();
  const counts = C.ratings.map(() => 0);
  const questions = [];
  for (const [sid, f] of m) {
    counts[f.rating]++;
    if (f.q) questions.push({ sid, text: f.q });
  }
  return { counts, questions, total: m.size };
}
function base(room) {
  return { phase: room.phase, timerEnd: room.timerEnd, now: Date.now(), code: room.code, locked: room.locked, voting: room.voting, finalRules: room.finalRules };
}
function studentSnap(room, st) {
  const s = Object.assign({ role: 'student' }, base(room));
  s.me = { name: st.name, chips: st.chips, thought: st.thought || '', groupId: st.groupId };
  s.bet = betView(room, st);
  s.cards = C.cards.map(c => { const g = room.groups.get(c.id); const n = g ? g.members.length : 0; return { id: c.id, n, full: n >= C.capacity }; });
  const g = st.groupId ? room.groups.get(st.groupId) : null;
  if (g) s.group = groupView(room, g);
  if (room.voting.comment) s.comments = itemsFor(room, 'comment', st);
  if (room.voting.rule && g) s.rules = itemsFor(room, 'rule', st);
  const cur = room.present.current ? room.groups.get(room.present.current) : null;
  if (cur) {
    const gv = groupView(room, cur);
    const mine = (room.fb.get(cur.id) || new Map()).get(st.sid) || null;
    s.present = { group: gv, own: st.groupId === cur.id, mine, speaker: room.present.speaker || '' };
  }
  if (g && room.fb.has(g.id)) s.received = fbTally(room, g.id);
  return s;
}
function teacherSnap(room) {
  const s = Object.assign({ role: 'teacher' }, base(room));
  s.students = [...room.students.values()].map(st => ({ sid: st.sid, name: st.name, chips: st.chips, groupId: st.groupId, online: st.online, thought: st.thought || '' }));
  s.groups = [...room.groups.values()].filter(g => g.members.length).map(g => Object.assign(groupView(room, g), { done: room.present.done.includes(g.id) }));
  const b = room.bet, r = b.round;
  s.bet = { round: r, status: b.status, total: C.rounds.length, answered: r >= 0 ? Object.keys(b.answers[r]).length : 0 };
  if (r >= 0) {
    const R = C.rounds[r];
    Object.assign(s.bet, { title: R.title, statements: R.statements, answer: R.answer, explain: R.explain, commentRound: r === C.commentRound });
    s.bet.top = leaderboard(room, 5);
    if (b.status === 'revealed') s.bet.dist = distribution(room, r);
  }
  s.items = [...room.items.values()].filter(i => !i.hidden).map(i => ({ id: i.id, kind: i.kind, text: i.text, name: i.name, hearts: i.hearts.size }));
  const cur = room.present.current;
  s.present = { current: cur, done: room.present.done, speaker: room.present.speaker || '' };
  if (cur && room.groups.get(cur)) { s.present.group = groupView(room, room.groups.get(cur)); s.present.fb = fbTally(room, cur); }
  return s;
}

function send(ws, o) { if (ws.readyState === 1) ws.send(JSON.stringify(o)); }
function broadcast(room) {
  if (room._t) return;
  room._t = setTimeout(() => {
    room._t = null;
    const t = teacherSnap(room);
    for (const ws of room.clients) {
      if (ws.role === 'teacher') send(ws, { t: 'state', s: t });
      else { const st = room.students.get(ws.sid); if (st) send(ws, { t: 'state', s: studentSnap(room, st) }); }
    }
  }, 40);
}
function cfgFor() {
  return { cards: C.cards, qTypes: C.qTypes, tags: C.tags, verdicts: C.verdicts, ratings: C.ratings, capacity: C.capacity, maxBet: C.maxBet, phases: C.phases, rounds: C.rounds.length, commentRound: C.commentRound };
}

// ---------- HTTP ----------
app.post('/api/create', (req, res) => {
  if (String(req.body.pin) !== PIN) return res.status(403).json({ ok: false });
  const room = makeRoom(); rooms.set(room.code, room);
  res.json({ ok: true, code: room.code });
});
app.get('/api/qr', async (req, res) => {
  try { const svg = await QRCode.toString(String(req.query.u || ''), { type: 'svg', margin: 1, color: { dark: '#1d2a24', light: '#ffffff' } }); res.type('image/svg+xml').send(svg); }
  catch (e) { res.status(400).end(); }
});
app.post('/api/photo', express.raw({ type: '*/*', limit: '12mb' }), (req, res) => {
  const room = rooms.get(String(req.query.code));
  const st = room && room.students.get(String(req.query.sid));
  const g = st && st.groupId && room.groups.get(st.groupId);
  if (!g || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ ok: false });
  g.photo = req.body; g.photoAt = Date.now(); broadcast(room);
  res.json({ ok: true });
});
app.get('/api/photo/:code/:gid', (req, res) => {
  const room = rooms.get(req.params.code);
  const g = room && room.groups.get(Number(req.params.gid));
  if (!g || !g.photo) return res.status(404).end();
  res.set('Cache-Control', 'no-store').type('image/jpeg').send(g.photo);
});

// ---------- 동작 ----------
function removeFromGroup(room, st) {
  const g = st.groupId && room.groups.get(st.groupId);
  if (g) {
    g.members = g.members.filter(x => x !== st.sid);
    if (!g.members.length) {
      room.groups.delete(g.id); room.items.delete('r-' + g.id);
      if (room.present.current === g.id) room.present.current = null;
    }
  }
  st.groupId = null;
}
function studentAct(room, st, m) {
  const b = room.bet, r = b.round;
  switch (m.t) {
    case 'bet': {
      if (r < 0 || b.status !== 'open') return;
      const choice = Number(m.choice), chips = Number(m.chips);
      if (!Number.isInteger(choice) || choice < 0 || choice >= C.rounds[r].statements.length) return;
      if (!Number.isInteger(chips) || chips < 1 || chips > Math.min(C.maxBet, st.chips)) return;
      b.answers[r][st.sid] = { choice, chips, tags: [] };
      break;
    }
    case 'tags': {
      const a = r >= 0 && b.answers[r][st.sid];
      if (!a || b.status !== 'revealed') return;
      a.tags = (m.tags || []).map(Number).filter(i => i >= 0 && i < C.tags.length).slice(0, 1);
      break;
    }
    case 'comment': {
      if (r !== C.commentRound || b.status !== 'revealed') return;
      const text = clip(m.text, 60);
      if (!text) { room.items.delete('c-' + st.sid); break; }
      const it = room.items.get('c-' + st.sid);
      if (it) { it.text = text; it.hidden = false; }
      else room.items.set('c-' + st.sid, { id: 'c-' + st.sid, kind: 'comment', text, owner: st.sid, name: st.name, hearts: new Set() });
      break;
    }
    case 'heart': {
      const it = room.items.get(String(m.id));
      if (!it || it.hidden || !room.voting[it.kind]) return;
      const mine = it.kind === 'comment' ? st.sid : st.groupId;
      if (it.owner === mine) return;
      if (it.hearts.has(st.sid)) it.hearts.delete(st.sid);
      else {
        const used = [...room.items.values()].filter(i => i.kind === it.kind && !i.hidden && i.hearts.has(st.sid)).length;
        if (used >= 3) return;
        it.hearts.add(st.sid);
      }
      break;
    }
    case 'pick': {
      if (room.locked) return;
      const id = Number(m.id);
      if (!C.cards.some(c => c.id === id) || st.groupId === id) return;
      const g = room.groups.get(id);
      if (g && g.members.length >= C.capacity) return;
      removeFromGroup(room, st);
      let gg = room.groups.get(id);
      if (!gg) { gg = { id, members: [], question: '', claims: [{ text: '', verdict: '', evidence: '', link: '' }, { text: '', verdict: '', evidence: '', link: '' }], photo: null, photoAt: null, rule: '' }; room.groups.set(id, gg); }
      gg.members.push(st.sid); st.groupId = id;
      break;
    }
    case 'thought': st.thought = clip(m.text, 120); break;
    case 'q': {
      const g = st.groupId && room.groups.get(st.groupId); if (!g) return;
      if (m.question !== undefined) g.question = clip(m.question, 100);
      if (m.c0 !== undefined) g.claims[0].text = clip(m.c0, 120);
      if (m.c1 !== undefined) g.claims[1].text = clip(m.c1, 120);
      break;
    }
    case 'verdict': {
      const g = st.groupId && room.groups.get(st.groupId); if (!g) return;
      const i = Number(m.idx); if (i !== 0 && i !== 1) return;
      const c = g.claims[i];
      if (m.verdict !== undefined) c.verdict = C.verdicts.includes(m.verdict) ? m.verdict : '';
      if (m.evidence !== undefined) c.evidence = clip(m.evidence, 160);
      if (m.link !== undefined) c.link = clip(m.link, 200);
      break;
    }
    case 'rule': {
      const g = st.groupId && room.groups.get(st.groupId); if (!g) return;
      const text = clip(m.text, 50); g.rule = text;
      const id = 'r-' + g.id;
      if (!text) { room.items.delete(id); break; }
      const it = room.items.get(id);
      if (it) it.text = text;
      else room.items.set(id, { id, kind: 'rule', text, owner: g.id, name: '모둠 ' + g.id, hearts: new Set() });
      break;
    }
    case 'fb': {
      const cur = room.present.current;
      if (!cur || st.groupId === cur) return;
      const rating = Number(m.rating);
      if (!Number.isInteger(rating) || rating < 0 || rating >= C.ratings.length) return;
      if (!room.fb.has(cur)) room.fb.set(cur, new Map());
      room.fb.get(cur).set(st.sid, { rating, q: clip(m.q, 60) });
      break;
    }
    default: return;
  }
  broadcast(room);
}
function teacherAct(room, m) {
  const b = room.bet;
  switch (m.t) {
    case 'phase': if (C.phases.some(p => p.key === m.v)) { room.phase = m.v; room.timerEnd = null; } break;
    case 'round': {
      const r = Number(m.v); if (!(r >= 0 && r < C.rounds.length)) return;
      b.round = r; b.status = 'story'; b.answers[r] = {};
      for (const st of room.students.values()) if (st.chips <= 0) st.chips = 1; // 구제 칩
      room.items.forEach((it, k) => { if (it.kind === 'comment' && r === C.commentRound) room.items.delete(k); });
      break;
    }
    case 'openbet': { if (b.round >= 0 && b.status === 'story') b.status = 'open'; break; }
    case 'reveal': {
      const r = b.round; if (r < 0 || b.status !== 'open') return;
      const R = C.rounds[r];
      for (const [sid, a] of Object.entries(b.answers[r])) {
        const st = room.students.get(sid); if (!st) continue;
        const ok = a.choice === R.answer; const delta = ok ? a.chips : -a.chips;
        st.chips = Math.max(0, st.chips + delta);
        a.result = { ok, delta };
      }
      b.status = 'revealed';
      break;
    }
    case 'lock': room.locked = !!m.v; break;
    case 'timer': room.timerEnd = m.min > 0 ? Date.now() + Number(m.min) * 60000 : null; break;
    case 'voting': if (room.voting[m.kind] !== undefined) room.voting[m.kind] = !!m.v; break;
    case 'del': { const it = room.items.get(String(m.id)); if (it) it.hidden = true; break; }
    case 'delfb': { const f = room.fb.get(Number(m.gid)); const e = f && f.get(String(m.sid)); if (e) e.q = ''; break; }
    case 'delphoto': { const g = room.groups.get(Number(m.gid)); if (g) { g.photo = null; g.photoAt = null; } break; }
    case 'present': {
      if (m.a === 'clear') { room.present.current = null; room.present.speaker = ''; break; }
      if (m.a === 'speaker') {
        const cg = room.groups.get(room.present.current);
        if (cg && cg.members.length) { const sid = cg.members[Math.floor(Math.random() * cg.members.length)]; room.present.speaker = room.students.get(sid).name; }
        break;
      }
      let gid = Number(m.gid);
      if (m.a === 'draw') {
        const pool = [...room.groups.values()].filter(g => g.members.length && !room.present.done.includes(g.id)).map(g => g.id);
        if (!pool.length) return;
        gid = pool[Math.floor(Math.random() * pool.length)];
      }
      if (!room.groups.has(gid)) return;
      room.present.current = gid;
      room.present.speaker = '';
      if (!room.present.done.includes(gid)) room.present.done.push(gid);
      break;
    }
    case 'reset_present': room.present = { current: null, done: [], speaker: '' }; room.fb = new Map(); break;
    case 'setrules': room.finalRules = (Array.isArray(m.rules) ? m.rules : []).map(x => clip(x, 80)).filter(Boolean).slice(0, 6); break;
    case 'kick': { const st = room.students.get(String(m.sid)); if (st) { removeFromGroup(room, st); room.students.delete(st.sid); } break; }
    default: return;
  }
  broadcast(room);
}

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', ws => {
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'cfg', c: cfgFor() });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'join') {
      const room = rooms.get(String(m.code));
      if (!room) return send(ws, { t: 'err', m: '없는 방이에요. 코드를 다시 확인해 주세요.' });
      const name = clip(m.name, 8);
      if (!name) return send(ws, { t: 'err', m: '이름을 입력해 주세요.' });
      let st = m.sid && room.students.get(String(m.sid));
      if (!st) {
        const sid = uid();
        st = { sid, name, chips: C.startChips, groupId: null, thought: '', online: true };
        room.students.set(sid, st);
      } else st.name = name;
      st.online = true; ws.role = 'student'; ws.room = room; ws.sid = st.sid; room.clients.add(ws);
      send(ws, { t: 'joined', code: room.code, sid: st.sid, name: st.name });
      broadcast(room); return;
    }
    if (m.t === 'tjoin') {
      const room = rooms.get(String(m.code));
      if (String(m.pin) !== PIN) return send(ws, { t: 'err', m: '비밀번호가 맞지 않음.' });
      if (!room) return send(ws, { t: 'err', m: '없는 방입니다.' });
      ws.role = 'teacher'; ws.room = room; room.clients.add(ws);
      send(ws, { t: 'tjoined', code: room.code }); broadcast(room); return;
    }
    const room = ws.room; if (!room) return;
    if (ws.role === 'teacher') {
      if (m.t === 'close') { rooms.delete(room.code); room.groups.forEach(g => { g.photo = null; }); for (const c of room.clients) send(c, { t: 'closed' }); return; }
      teacherAct(room, m);
    } else {
      const st = room.students.get(ws.sid); if (st) studentAct(room, st, m);
    }
  });
  ws.on('close', () => {
    const room = ws.room; if (!room) return;
    room.clients.delete(ws);
    if (ws.role === 'student') {
      const st = room.students.get(ws.sid);
      if (st && ![...room.clients].some(c => c.sid === ws.sid)) st.online = false;
    }
    broadcast(room);
  });
});
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; try { ws.ping(); } catch (e) { /* noop */ } }
  const now = Date.now();
  for (const [k, r] of rooms) if (now - r.created > ROOM_TTL) rooms.delete(k);
}, 30000);

server.listen(PORT, '0.0.0.0', () => console.log('수업 서버 시작: http://localhost:' + PORT + '  (교사 화면: /teacher, 비밀번호: ' + PIN + ')'));
