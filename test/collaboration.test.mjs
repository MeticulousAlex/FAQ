import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import assert from 'node:assert/strict';
import test from 'node:test';

test('роль, трансляция закрепления, конфликт правок и хранение после перезапуска', { timeout: 5000 }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'dynasty-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  process.env.DATA_FILE = join(temp, 'data.json');
  let { handleRequest } = await import('../server.mjs?instance=1');

  async function request(path, data, cookie) {
    const req = Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]);
    Object.assign(req, {
      method: data === undefined ? 'GET' : 'POST',
      url: '/api/' + path,
      headers: { cookie, 'content-type': 'application/json' }
    });
    let send;
    const response = new Promise(resolve => { send = resolve; });
    const output = new PassThrough();
    const headers = new Headers();
    output.setHeader = (key, value) => headers.set(key, value);
    output.writeHead = (status, values) => {
      Object.entries(values).forEach(([key, value]) => headers.set(key, value));
      output.headersSent = true;
      send(new Response(Readable.toWeb(output), { status, headers }));
    };
    void handleRequest(req, output);
    return response;
  }
  async function client() {
    const session = await request('session', {});
    const cookie = session.headers.get('set-cookie').split(';')[0];
    return (path, data) => request(path, data, cookie);
  }
  const [owner, host, spectator, editor, extra] = await Promise.all(Array.from({ length: 5 }, client));
  const created = await owner('scripts', { name: 'Пилот', hosts: 2, rows: [
    { type: 'heading', text: 'Блок' }, { type: 'question', text: 'Первый вопрос?', important: true }
  ] });
  assert.equal(created.status, 201);
  const state = await created.json();
  const base = 'scripts/' + state.id;
  const [heading, question] = state.rows;
  const keyFor = role => state.invites.find(invite => invite.role === role).key;
  assert.equal((await host(base + '/join', { key: keyFor('Ведущий') })).status, 200);
  assert.equal((await extra(base + '/join', { key: keyFor('Ведущий') })).status, 409);
  assert.equal((await spectator(base + '/join', { key: keyFor('Зритель') })).status, 200);
  assert.equal((await editor(base + '/join', { key: keyFor('Редактор') })).status, 200);
  assert.equal((await extra(base)).status, 404);

  const eventResponse = await spectator(base + '/events');
  const reader = eventResponse.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());
  let buffer = '';
  async function event() {
    while (!buffer.includes('\n\n')) {
      const result = await reader.read();
      assert.equal(result.done, false);
      buffer += result.value;
    }
    const separator = buffer.indexOf('\n\n');
    const data = buffer.slice(0, separator);
    buffer = buffer.slice(separator + 2);
    return JSON.parse(data.slice('data: '.length));
  }
  assert.equal((await event()).invites, undefined);
  const claim = { action: 'claim', id: question.id, claim: true };
  const path = base + '/actions';
  assert.equal((await spectator(path, claim)).status, 403);
  const claims = await Promise.all([owner(path, claim), host(path, claim)]);
  assert.deepEqual(claims.map(response => response.status).sort(), [200, 409]);
  const winner = claims[0].ok ? 0 : 1;
  assert.equal((await event()).rows[1].host, winner);
  await reader.cancel();

  const edit = { action: 'edit', id: question.id, rev: 0, row: { text: 'Уточнённый вопрос?', important: false } };
  assert.equal((await host(path, edit)).status, 403);
  assert.equal((await editor(path, edit)).status, 200);
  assert.equal((await owner(path, edit)).status, 409);
  const move = { action: 'move', id: question.id, before: heading.id, orderVersion: 0 };
  assert.equal((await editor(path, move)).status, 200);
  assert.equal((await owner(path, move)).status, 409);

  ({ handleRequest } = await import('../server.mjs?instance=2'));
  const snapshot = await (await owner(base)).json();
  assert.equal(snapshot.rows[0].host, winner);
  assert.equal(snapshot.rows[0].text, 'Уточнённый вопрос?');
  assert.equal(snapshot.rows[0].important, false);
});
