// Cloudflare Worker — HTTP API 와 웹소켓 연결을 방(Durable Object)으로 넘김. 화면 파일은 Static Assets(public/)가 처리.
import { renderSVG } from 'uqr';
import DECK from '../slides/deck.html';  // 수업 슬라이드(정답·교사 메모 포함). public/에 두지 않고 PIN 확인 뒤에만 보여 줌
export { Room } from './room.js';

const CODE = /^\d{4}$/;
const MAX_PHOTO = 1.5 * 1024 * 1024;

function json(o, status = 200) {
  return new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
function pinOk(env, pin) { return !!env.TEACHER_PIN && String(pin) === String(env.TEACHER_PIN); }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/ws') {
      const c = url.searchParams.get('c') || '';
      if (!CODE.test(c)) return new Response('bad code', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      return env.ROOM.getByName(c).fetch(request);
    }

    if (p === '/api/create' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch (e) { /* 빈 본문 */ }
      if (!pinOk(env, body && body.pin)) return json({ ok: false }, 403);
      for (let i = 0; i < 10; i++) {
        const code = String(Math.floor(1000 + Math.random() * 9000));
        if (await env.ROOM.getByName(code).create(code)) return json({ ok: true, code });
      }
      return json({ ok: false }, 503);
    }

    if (p === '/api/qr' && request.method === 'GET') {
      try {
        const svg = renderSVG(String(url.searchParams.get('u') || ''), { border: 1, whiteColor: '#ffffff', blackColor: '#1d2a24' });
        return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
      } catch (e) { return new Response(null, { status: 400 }); }
    }

    if (p === '/api/photo' && request.method === 'POST') {
      const code = url.searchParams.get('code') || '', sid = url.searchParams.get('sid') || '';
      const len = Number(request.headers.get('Content-Length') || 0);
      if (!CODE.test(code) || len > MAX_PHOTO) return json({ ok: false }, 400);
      const buf = await request.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > MAX_PHOTO) return json({ ok: false }, 400);
      const ok = await env.ROOM.getByName(code).putPhoto(sid, buf);
      return ok ? json({ ok: true }) : json({ ok: false }, 400);
    }

    const ph = p.match(/^\/api\/photo\/(\d{4})\/(\d+)$/);
    if (ph && request.method === 'GET') {
      const bytes = await env.ROOM.getByName(ph[1]).getPhoto(Number(ph[2]));
      if (!bytes) return new Response(null, { status: 404 });
      return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } });
    }

    // 결과 저장: 교사 PIN 이 맞을 때만 방 데이터 전체를 줌
    if (p === '/api/export' && request.method === 'GET') {
      const code = url.searchParams.get('code') || '';
      if (!CODE.test(code) || !pinOk(env, url.searchParams.get('pin') || '')) return json({ ok: false }, 403);
      const room = await env.ROOM.getByName(code).exportData();
      if (!room) return json({ ok: false }, 404);
      const r = json({ ok: true, room }); r.headers.set('Cache-Control', 'no-store'); return r;
    }

    if (p === '/slides' && request.method === 'GET') {
      if (!pinOk(env, url.searchParams.get('pin') || '')) return new Response('교사 비밀번호가 필요해요.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      return new Response(DECK, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    if (p === '/teacher') return env.ASSETS.fetch(new Request(new URL('/teacher.html', url), request));
    return env.ASSETS.fetch(request);
  }
};
