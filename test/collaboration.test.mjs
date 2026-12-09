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
  const keyFor = role => state.invites.find(invite => invite.role === role && (role !== 'Ведущий' || invite.host === 1)).key;
  assert.equal((await host(base + '/join', { key: keyFor('Ведущий') })).status, 200);
  assert.equal((await extra(base)).status, 404);
  assert.equal((await extra(base + '/join', { key: keyFor('Ведущий') })).status, 200);
  assert.equal((await spectator(base + '/join', { key: keyFor('Зритель') })).status, 200);
  assert.equal((await editor(base + '/join', { key: keyFor('Редактор') })).status, 200);
  assert.equal((await spectator(base + '/invites', {})).status, 403);
  assert.equal((await editor(base + '/invites', {})).status, 200);
  assert.equal((await spectator(base + '/actions', { action: 'settings', role: 0 })).status, 403);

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
  if (winner === 0) assert.equal((await extra(path, { ...claim, claim: false })).status, 409);
  await reader.cancel();

  const edit = { action: 'edit', id: question.id, rev: 0, row: { text: 'Уточнённый вопрос?', important: false } };
  assert.equal((await spectator(path, edit)).status, 403);
  assert.equal((await host(path, edit)).status, 200);
  assert.equal((await owner(path, edit)).status, 409);
  const move = { action: 'move', id: question.id, before: heading.id, orderVersion: 0 };
  assert.equal((await editor(path, move)).status, 200);
  assert.equal((await owner(path, move)).status, 409);

  ({ handleRequest } = await import('../server.mjs?instance=2'));
  const snapshot = await (await owner(base)).json();
  assert.equal(snapshot.rows[0].host, winner);
  assert.equal(snapshot.rows[0].text, 'Уточнённый вопрос?');
  assert.equal(snapshot.rows[0].important, false);
  const updatedEvents = await spectator(base + '/events');
  const updates = updatedEvents.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => updates.cancel());
  await updates.read();

  const removeQuestion = { action: 'delete-question', id: question.id, rev: 1 };
  assert.equal((await spectator(path, removeQuestion)).status, 403);
  assert.equal((await editor(path, { ...removeQuestion, rev: 0 })).status, 409);
  assert.equal((await editor(path, { ...removeQuestion, id: heading.id })).status, 404);
  const removed = await editor(path, removeQuestion);
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).rows.map(row => row.id), [heading.id]);
  assert.match((await updates.read()).value, /^data: /);

  const deleteScript = base + '/delete';
  assert.equal((await editor(deleteScript, {})).status, 403);
  assert.equal((await owner(deleteScript, {})).status, 200);
  assert.match((await updates.read()).value, /event: deleted/);
  assert.equal((await spectator(base)).status, 404);
  assert.equal((await owner(deleteScript, {})).status, 404);
  assert.equal((await extra(base + '/join', { key: keyFor('Зритель') })).status, 404);
  ({ handleRequest } = await import('../server.mjs?instance=3'));
  assert.deepEqual(await (await owner('scripts')).json(), []);

  const createdAsEditor = await owner('scripts', {
    name: 'Роли', hosts: 2, hostNames: ['Интервьюер', 'Гость'], role: 'editor',
    rows: [{ type: 'question', text: 'Новый вопрос?' }]
  });
  assert.equal(createdAsEditor.status, 201);
  const rolesState = await createdAsEditor.json();
  const roleBase = 'scripts/' + rolesState.id;
  const rolePath = roleBase + '/actions';
  assert.equal(rolesState.member.owner, true);
  assert.equal(rolesState.member.host, null);
  const newClaim = { action: 'claim', claim: true, id: rolesState.rows[0].id };
  assert.equal((await owner(rolePath, newClaim)).status, 403);
  const switched = await owner(rolePath, { action: 'settings', role: 1, hostNames: ['', 'Соведущий'] });
  const result = await switched.json();
  assert.equal(result.member.role, 'Ведущий');
  assert.equal(result.member.owner, true);
  assert.deepEqual(result.hosts.map(h => h.name), ['Ведущий №1', 'Соведущий']);
  assert.equal((await owner(rolePath, newClaim)).status, 200);
  const hostLink = rolesState.invites.find(invite => invite.host === 1).key;
  assert.equal((await host(roleBase + '/join', { key: hostLink })).status, 200);
  assert.equal((await host(rolePath, { action: 'settings', hostColors: [{ host: 0, color: '#ffffff' }] })).status, 403);
  assert.equal((await owner(rolePath, { action: 'settings', hostColors: [{ host: 1, color: 'red' }] })).status, 400);
  const colored = await host(rolePath, { action: 'settings', hostColors: [{ host: 1, color: '#9BACCF' }] });
  assert.equal(colored.status, 200);
  const recolored = await colored.json();
  assert.equal(recolored.hosts[1].color, '#9baccf');
  assert.equal(recolored.rows[0].host, 1);
  const viewerLink = rolesState.invites.find(invite => invite.role === 'Зритель').key;
  const viewerAccess = await spectator(roleBase + '/join', { key: viewerLink });
  assert.equal((await viewerAccess.json()).hosts[1].color, '#9baccf');
  assert.equal((await spectator(rolePath, { action: 'settings', hostColors: [{ host: 1, color: '#ffffff' }] })).status, 403);
  assert.equal((await host(rolePath, newClaim)).status, 200);
  const ownView = await (await owner(roleBase)).json();
  const hostView = await (await host(roleBase)).json();
  const viewerView = await (await spectator(roleBase)).json();
  const editorLink = rolesState.invites.find(invite => invite.role === 'Редактор').key;
  const editorView = await (await editor(roleBase + '/join', { key: editorLink })).json();
  for (const snapshot of [ownView, hostView, viewerView, editorView]) {
    assert.equal(snapshot.rows[0].host, 1);
    assert.equal(snapshot.hosts[1].color, '#9baccf');
    assert.equal('claimant' in snapshot.rows[0], false);
  }
  assert.equal(ownView.rows[0].mine, true);
  assert.equal(hostView.rows[0].mine, true);
  assert.equal(viewerView.rows[0].mine, false);
  assert.equal(editorView.rows[0].mine, false);
  const link = rolesState.invites.find(invite => invite.role === 'Редактор').key;
  assert.equal((await owner(roleBase + '/join', { key: link })).status, 200);
  const afterLink = await (await owner(roleBase)).json();
  assert.equal(afterLink.member.role, 'Редактор');
  assert.equal(afterLink.member.owner, true);
  assert.equal(afterLink.rows[0].host, 1);
  assert.equal(afterLink.rows[0].mine, false);
  assert.equal((await host(rolePath, { action: 'delete-question', id: newClaim.id, rev: 0 })).status, 403);
  const otherRole = await (await owner(rolePath, { action: 'settings', role: 0 })).json();
  assert.equal(otherRole.rows[0].host, 1);
  assert.equal(otherRole.rows[0].mine, false);
  assert.equal((await owner(rolePath, newClaim)).status, 409);
  const returned = await (await owner(rolePath, { action: 'settings', role: 1 })).json();
  assert.equal(returned.rows[0].host, 1);
  assert.equal(returned.rows[0].mine, true);
  const released = await (await host(rolePath, { ...newClaim, claim: false })).json();
  assert.equal(released.rows[0].host, null);
  assert.equal((await spectator(rolePath, { action: 'enter-role', role: 0 })).status, 403);
  const observed = await (await owner(rolePath, { action: 'enter-role', role: 'viewer' })).json();
  assert.equal(observed.member.canManage, false);
  assert.equal(observed.member.mayReturn, true);
  assert.equal((await owner(rolePath, { action: 'enter-role', role: 'editor' })).status, 200);

  const receivers = await Promise.all([host, spectator, editor, owner].map(async client => {
    const response = await client(roleBase + '/events');
    const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
    t.after(() => stream.cancel());
    await stream.read();
    return stream;
  }));
  const publishToAll = async (client, change) => {
    const response = await client(rolePath, change);
    assert.equal(response.status, 200);
    const changed = await response.json();
    for (const stream of receivers) {
      const { value } = await stream.read();
      assert.equal(JSON.parse(value.slice('data: '.length)).version, changed.version);
    }
    return changed;
  };
  const added = await publishToAll(owner, { action: 'add', row: { type: 'question', text: 'Общий вопрос' } });
  const addedId = added.rows.at(-1).id;
  await publishToAll(host, { action: 'edit', id: addedId, rev: 0, row: { text: 'Общая правка' } });
  await publishToAll(owner, { action: 'delete-question', id: addedId, rev: 1 });
  assert.equal((await host(rolePath, { ...newClaim, claim: true })).status, 200);
  for (const stream of receivers) await stream.read();
  const beforeImport = await (await owner(roleBase)).json();
  const importAction = { action: 'import', version: beforeImport.version, rows: [
    { type: 'heading', text: 'Новый блок' },
    { type: 'question', text: beforeImport.rows[0].text }
  ] };
  assert.equal((await spectator(rolePath, importAction)).status, 403);
  assert.equal((await owner(rolePath, { ...importAction, version: beforeImport.version - 1 })).status, 409);
  const imported = await publishToAll(owner, importAction);
  assert.equal(imported.rows.length, 2);
  assert.equal(imported.rows[0].type, 'heading');
  assert.equal(imported.rows[1].id, newClaim.id);
  assert.equal(imported.rows[1].host, 1);
  await Promise.all(receivers.map(stream => stream.cancel()));
  assert.equal((await owner(roleBase + '/delete', {})).status, 200);

});
