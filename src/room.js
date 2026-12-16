// 방 1개 = Durable Object 1개 (이름 = 방 코드). 방 상태는 DO 저장소에 저장해서 잠들거나 재시작해도 남음.
import { DurableObject } from 'cloudflare:workers';
import { C, uid, clip, makeRoom, studentSnap, teacherSnap, cfgFor, studentAct, teacherAct, ROOM_TTL } from './logic.js';

// ---------- 저장 형태 변환 (Map/Set ↔ 배열) ----------
function toStore(room) {
  return {
    code: room.code, created: room.created, phase: room.phase, timerEnd: room.timerEnd, locked: room.locked,
    students: [...room.students.values()].map(st => ({ sid: st.sid, name: st.name, chips: st.chips, groupId: st.groupId, thought: st.thought, criteria: st.criteria || '' })),
    groups: [...room.groups.values()].map(g => Object.assign({}, g, { photo: !!g.photo })),
    bet: room.bet,
    items: [...room.items.values()].map(it => Object.assign({}, it, { hearts: [...it.hearts] })),
    voting: room.voting, present: room.present, finalRules: room.finalRules,
    fb: [...room.fb].map(([gid, m]) => [gid, [...m]])
  };
}
function fromStore(o) {
  return {
    code: o.code, created: o.created, phase: o.phase, timerEnd: o.timerEnd, locked: o.locked,
    students: new Map(o.students.map(st => [st.sid, Object.assign({}, st, { online: false })])),
    groups: new Map(o.groups.map(g => [g.id, Object.assign({}, g, { photo: g.photo || null })])),
    bet: o.bet,
    items: new Map(o.items.map(it => [it.id, Object.assign({}, it, { hearts: new Set(it.hearts) })])),
    voting: o.voting, present: o.present, finalRules: o.finalRules,
    fb: new Map(o.fb.map(([gid, arr]) => [gid, new Map(arr)]))
  };
}

const MAX_PHOTO = 1.5 * 1024 * 1024;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.t = null;
    ctx.blockConcurrencyWhile(async () => {
      const o = await ctx.storage.get('state');
      if (o) this.attach(fromStore(o));
    });
  }

  attach(room) {
    this.room = room;
    room._changed = () => { this.save(); this.schedule(); };
  }
  // 저장 → 방송 순서: put 이 끝나기 전에는 Durable Object 가 바깥으로 메시지를 내보내지 않음(output gate)
  save() { if (this.room) this.ctx.storage.put('state', toStore(this.room)); }

  sockets(except) {
    return this.ctx.getWebSockets().filter(ws => ws !== except && ws.readyState === 1);
  }
  send(ws, o) { try { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } catch (e) { /* 끊긴 소켓 */ } }

  // 40ms 모아서 방송. 타이머가 사라져도(잠들었다 깨어나도) 다음 이벤트에서 다시 방송됨
  schedule(except) {
    if (this.t) return;
    this.t = setTimeout(() => { this.t = null; this.flush(except); }, 40);
  }
  flush(except) {
    const room = this.room; if (!room) return;
    const list = this.sockets(except);
    const on = new Set(list.map(ws => (ws.deserializeAttachment() || {})).filter(a => a.role === 'student').map(a => a.sid));
    for (const st of room.students.values()) st.online = on.has(st.sid);
    const t = teacherSnap(room);
    for (const ws of list) {
      const a = ws.deserializeAttachment() || {};
      if (a.role === 'teacher') this.send(ws, { t: 'state', s: t });
      else if (a.role === 'student') { const st = room.students.get(a.sid); if (st) this.send(ws, { t: 'state', s: studentSnap(room, st) }); }
    }
  }

  // ---------- Worker 에서 부르는 함수 ----------
  async create(code) {
    if (this.room) return false;
    this.attach(makeRoom(code));
    await this.ctx.storage.put('state', toStore(this.room));
    await this.ctx.storage.setAlarm(this.room.created + ROOM_TTL);
    return true;
  }
  async putPhoto(sid, bytes) {
    const room = this.room;
    const st = room && room.students.get(String(sid));
    const g = st && st.groupId && room.groups.get(st.groupId);
    if (!g || !bytes || !bytes.byteLength || bytes.byteLength > MAX_PHOTO) return false;
    await this.ctx.storage.put('photo:' + g.id, new Uint8Array(bytes));
    g.photo = true; g.photoAt = Date.now();
    room._changed();
    return true;
  }
  // 교사 결과 저장용: 방에 있는 학생 작성 데이터 전체 (사진 바이트는 /api/photo 로 따로 받음)
  async exportData() { return this.room ? toStore(this.room) : null; }
  async getPhoto(gid) {
    const g = this.room && this.room.groups.get(Number(gid));
    if (!g || !g.photo) return null;
    return (await this.ctx.storage.get('photo:' + g.id)) || null;
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({});
    this.send(pair[1], { t: 'cfg', c: cfgFor() });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const room = this.room;
    if (m.t === 'join') {
      if (!room || String(m.code) !== room.code) return this.send(ws, { t: 'err', m: '없는 방이에요. 코드를 다시 확인해 주세요.' });
      const name = clip(m.name, 8);
      if (!name) return this.send(ws, { t: 'err', m: '이름을 입력해 주세요.' });
      let st = m.sid && room.students.get(String(m.sid));
      if (!st) {
        const sid = uid();
        st = { sid, name, chips: C.startChips, groupId: null, thought: '', online: true };
        room.students.set(sid, st);
      } else st.name = name;
      st.online = true;
      ws.serializeAttachment({ role: 'student', sid: st.sid });
      this.save();
      this.send(ws, { t: 'joined', code: room.code, sid: st.sid, name: st.name });
      this.schedule(); return;
    }
    if (m.t === 'tjoin') {
      if (!this.env.TEACHER_PIN || String(m.pin) !== String(this.env.TEACHER_PIN)) return this.send(ws, { t: 'err', m: '비밀번호가 맞지 않음.' });
      if (!room || String(m.code) !== room.code) return this.send(ws, { t: 'err', m: '없는 방입니다.' });
      ws.serializeAttachment({ role: 'teacher' });
      this.send(ws, { t: 'tjoined', code: room.code }); this.schedule(); return;
    }
    if (!room) return;
    const a = ws.deserializeAttachment() || {};
    if (a.role === 'teacher') {
      if (m.t === 'close') { await this.closeRoom(true); return; }
      teacherAct(room, m);
      if (m.t === 'delphoto') { const g = room.groups.get(Number(m.gid)); if (!g || !g.photo) await this.ctx.storage.delete('photo:' + Number(m.gid)); }
    } else if (a.role === 'student') {
      const st = room.students.get(a.sid); if (st) studentAct(room, st, m);
    }
  }

  async webSocketClose(ws) {
    try { ws.close(1000); } catch (e) { /* 이미 닫힘 */ }
    if (this.room) this.schedule(ws);
  }
  async webSocketError(ws) { if (this.room) this.schedule(ws); }

  // 교사 close: 모두에게 closed 알리고 저장소 비움 / 12시간 만료: 소켓 닫고 저장소 비움
  async closeRoom(notify) {
    for (const ws of this.ctx.getWebSockets()) {
      if (notify) this.send(ws, { t: 'closed' });
      else { try { ws.close(1000, 'expired'); } catch (e) { /* noop */ } }
    }
    if (this.t) { clearTimeout(this.t); this.t = null; }
    this.room = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  async alarm() { await this.closeRoom(false); }
}
