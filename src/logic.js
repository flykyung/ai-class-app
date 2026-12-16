// 수업 계산 로직 — server.js(기존 Render 버전)에서 그대로 옮김. 계산 규칙은 바꾸지 않음.
// 달라진 점: 방 코드는 밖에서 받음(makeRoom), broadcast 는 Room(Durable Object)이 정한 저장·방송 함수를 부름.
import C from '../content.js';

export const ROOM_TTL = 12 * 60 * 60 * 1000;

function uid() { return Math.random().toString(36).slice(2, 10); }
function clip(s, n) { return String(s == null ? '' : s).trim().slice(0, n); }

function makeRoom(code) {
  return {
    code, created: Date.now(), phase: 'lobby', timerEnd: null, locked: false,
    students: new Map(), groups: new Map(),
    bet: { round: -1, status: 'idle', answers: [{}, {}, {}] },
    items: new Map(), voting: { comment: false, rule: false },
    present: { current: null, done: [], speaker: '' }, finalRules: [], fb: new Map()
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
  // 5명 모둠: 다섯 번째 학생은 D(근거 요구형)를 한 번 더 맡음
  return C.qTypes[Math.min(i, C.qTypes.length - 1)];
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

// 상태가 바뀌면 Room 이 저장한 뒤 40ms 모아서 방송함
function broadcast(room) { if (room._changed) room._changed(); }
function cfgFor() {
  return { cards: C.cards, qTypes: C.qTypes, tags: C.tags, verdicts: C.verdicts, ratings: C.ratings, capacity: C.capacity, maxBet: C.maxBet, phases: C.phases, rounds: C.rounds.length, commentRound: C.commentRound };
}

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
      if (room.voting.rule && g.rule) return; // 투표 중에는 이미 낸 제안을 고치거나 지울 수 없음 (새 제안은 받음)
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

export { C, uid, clip, makeRoom, studentSnap, teacherSnap, cfgFor, studentAct, teacherAct };
