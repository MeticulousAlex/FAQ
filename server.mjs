import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';

const file = process.env.DATA_FILE || 'local-data.json';
const connectionString = process.env.DATABASE_URL;
const pool = connectionString
  ? new (await import('pg')).default.Pool({ connectionString, allowExitOnIdle: true })
  : null;
if (process.env.RENDER && !pool) throw Error('DATABASE_URL is required on Render');
if (pool) await pool.query('CREATE TABLE IF NOT EXISTS scripts (id uuid PRIMARY KEY, state jsonb NOT NULL)');
let local = pool ? {} : await readFile(file, 'utf8').then(JSON.parse).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return {};
});
let queue = Promise.resolve();
async function save(id, change) {
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT state FROM scripts WHERE id=$1 FOR UPDATE', [id]);
      const state = change(rows[0]?.state);
      if (state === null) await client.query('DELETE FROM scripts WHERE id=$1', [id]);
      else await client.query('INSERT INTO scripts VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET state=excluded.state', [id, state]);
      await client.query('COMMIT');
      return state;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  const task = queue.then(async () => {
    const state = change(structuredClone(local[id]));
    const next = { ...local };
    if (state === null) delete next[id];
    else next[id] = state;
    await writeFile(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
    await rename(file + '.tmp', file);
    local = next;
    return state;
  });
  queue = task.catch(() => {});
  return task;
}
async function load(id) {
  if (!pool) return id ? local[id] : Object.values(local);
  if (id) return (await pool.query('SELECT state FROM scripts WHERE id=$1', [id])).rows[0]?.state;
  throw Error('Missing script selector');
}
const palette = ['#7bdff2','#c6abff','#99e27c','#ff9db8','#ffd275','#63e1c4','#a7b9ff','#ff997b'];
const token = () => randomBytes(24).toString('hex');
const roles = ['Владелец', 'Редактор', 'Ведущий', 'Зритель'];
const types = ['question', 'heading', 'subheading'];
const streams = new Map();

function requireThat(ok, code, message) {
  if (!ok) throw Object.assign(Error(message), { status: code });
}
function memberOf(state, session) {
  return state?.members[session];
}
function isOwner(member) {
  return member?.owner === true || member?.role === roles[0];
}
function canEdit(member) {
  return member?.role === roles[0] || member?.role === roles[1];
}
function canManage(member) {
  return Boolean(member && member.role !== roles[3]);
}
function hostName(value, index) {
  requireThat(typeof value === 'string' && value.trim().length <= 50, 400, 'Имя ведущего должно быть не длиннее 50 символов');
  return value.trim() || 'Ведущий №' + (index + 1);
}
function ownsClaim(row, member) {
  return member.host != null && row.host === member.host;
}
function assignRole(state, session, choice, mayReturn = false) {
  requireThat(choice === 'editor' || choice === 'viewer' ||
    (Number.isInteger(choice) && choice >= 0 && choice < state.hosts.length), 400, 'Выберите доступную роль');
  const previous = memberOf(state, session);
  const host = Number.isInteger(choice) ? choice : null;
  const role = host !== null ? roles[2] : choice === 'editor' ? roles[1] : roles[3];
  if (previous?.role === role && previous.host === host && Boolean(previous.mayReturn) === mayReturn) return false;
  state.members[session] = { role, host, owner: isOwner(previous), mayReturn };
  return true;
}
function ensureHostInvites(state) {
  state.hosts.forEach((_, host) => {
    if (!state.invites.some(invite => invite.host === host)) {
      state.invites.push({ role: roles[2], host, key: token() });
    }
  });
}
function view(state, session) {
  const member = memberOf(state, session);
  return {
    id: state.id, name: state.name, version: state.version, orderVersion: state.orderVersion,
    rows: state.rows.map(row => {
      const { claimant, ...visible } = row;
      return { ...visible, mine: ownsClaim(row, member) };
    }),
    hosts: state.hosts, member: { ...member, owner: isOwner(member), canEdit: canEdit(member), canManage: canManage(member) },
    ...(canManage(member) ? { invites: state.invites } : {})
  };
}
function entry(row) {
  requireThat(row && types.includes(row.type) && typeof row.text === 'string' &&
    row.text.trim() && row.text.length <= 4000, 400, 'Проверьте тип и текст элемента');
  return { id: randomUUID(), type: row.type, text: row.text.trim(),
    important: row.type === 'question' && row.important === true, host: null, rev: 0 };
}
async function body(req) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    requireThat(size < 1024 * 1024, 413, 'Слишком большой файл');
    parts.push(part);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(parts)); }
  catch { requireThat(false, 400, 'Некорректный JSON'); }
  requireThat(value && typeof value === 'object', 400, 'Некорректные данные');
  return value;
}
function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
function publish(state) {
  for (const stream of streams.get(state.id) || []) {
    if (memberOf(state, stream.session)) stream.send(state);
  }
}
function apply(state, session, data) {
  const me = memberOf(state, session);
  requireThat(me, 404, 'Сценарий недоступен');
  const row = state.rows.find(item => item.id === data.id);
  if (data.action === 'claim') {
    requireThat(me.host != null, 403, 'Закреплять вопросы могут ведущие');
    requireThat(row?.type === 'question' && typeof data.claim === 'boolean', 400, 'Выберите вопрос');
    const mine = ownsClaim(row, me);
    if (data.claim) {
      requireThat(row.host === null || mine, 409, 'Вопрос уже закреплён за другим ведущим');
      if (row.host !== null) return;
      row.host = me.host;
      delete row.claimant;
    } else {
      if (row.host === null) return;
      requireThat(mine, 409, 'Вопрос уже закреплён за другим ведущим');
      row.host = null;
      delete row.claimant;
    }
  } else if (data.action === 'enter-role') {
    requireThat(canManage(me) || me.mayReturn, 403, 'Роль можно изменить только по приглашению');
    assignRole(state, session, data.role, data.role === 'viewer');
  } else if (data.action === 'settings') {
    requireThat(canManage(me), 403, 'Роль можно изменить только по приглашению');
    if (data.hostNames !== undefined) {
      requireThat(canEdit(me) || isOwner(me), 403, 'Нужны права редактора для изменения имён');
      requireThat(Array.isArray(data.hostNames) && data.hostNames.length === state.hosts.length, 400, 'Проверьте имена ведущих');
      state.hosts.forEach((host, index) => { host.name = hostName(data.hostNames[index], index); });
    }
    if (data.hostColors !== undefined) {
      requireThat(Array.isArray(data.hostColors) && data.hostColors.length <= state.hosts.length, 400, 'Проверьте цвета ведущих');
      const changed = new Set();
      for (const entry of data.hostColors) {
        const { host, color } = entry || {};
        requireThat(Number.isInteger(host) && state.hosts[host] && !changed.has(host) &&
          typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color), 400, 'Проверьте цвет ведущего');
        requireThat(canEdit(me) || isOwner(me) || me.host === host, 403, 'Ведущий может менять только свой цвет');
        changed.add(host);
        state.hosts[host].color = color.toLowerCase();
      }
    }
    if (data.role !== undefined) {
      requireThat(data.role !== 'viewer', 400, 'Выберите ведущего или редактора');
      assignRole(state, session, data.role);
    }
  } else {
    requireThat(canEdit(me) || (me.host != null && data.action === 'edit' && row?.type === 'question'),
      403, 'Недостаточно прав для этого действия');
    if (data.action === 'add') {
      requireThat(state.rows.length < 500, 400, 'Достигнут предел в 500 элементов');
      state.rows.push(entry(data.row));
      state.orderVersion++;
    } else if (data.action === 'import') {
      requireThat(Array.isArray(data.rows) && data.rows.length > 0 && data.rows.length <= 500,
        400, 'В файле должно быть от 1 до 500 элементов');
      requireThat(data.version === state.version, 409, 'Сценарий изменился. Откройте импорт заново');
      const keyOf = row => JSON.stringify([row.type, row.text]);
      const existing = new Map();
      for (const row of state.rows) {
        const key = keyOf(row);
        if (!existing.has(key)) existing.set(key, []);
        existing.get(key).push(row);
      }
      state.rows = data.rows.map(value => {
        const incoming = entry(value);
        return existing.get(keyOf(incoming))?.shift() ?? incoming;
      });
      state.orderVersion++;
    } else if (data.action === 'edit') {
      requireThat(row, 404, 'Элемент не найден');
      requireThat(data.rev === row.rev, 409, 'Текст уже изменился. Откройте свежую версию');
      const changed = entry({ ...data.row, type: row.type });
      Object.assign(row, { text: changed.text, important: changed.important, rev: row.rev + 1 });
    } else if (data.action === 'delete-question') {
      requireThat(row?.type === 'question', 404, 'Вопрос не найден');
      requireThat(data.rev === row.rev, 409, 'Вопрос изменился. Откройте свежую версию');
      state.rows = state.rows.filter(item => item.id !== row.id);
      state.orderVersion++;
    } else if (data.action === 'move') {
      const index = state.rows.findIndex(item => item.id === data.before);
      requireThat(row && (data.before === null || index >= 0), 400, 'Некорректная позиция');
      requireThat(data.orderVersion === state.orderVersion, 409, 'Порядок уже изменился. Повторите перемещение');
      if (row.id === data.before) return;
      state.rows = state.rows.filter(item => item.id !== row.id);
      const destination = data.before === null ? state.rows.length : state.rows.findIndex(item => item.id === data.before);
      state.rows.splice(destination, 0, row);
      state.orderVersion++;
    } else requireThat(false, 400, 'Неизвестное действие');
  }
  state.version++;
}

const publicSample = !process.env.RENDER || process.env.PUBLIC_SAMPLE === '1';
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']], ['/sample.json', ['sample.json', 'application/json']]
]);
export async function handleRequest(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    const method = req.method;
    if (method === 'POST') {
      const site = req.headers['sec-fetch-site'];
      requireThat(!site || site === 'same-origin' || site === 'none', 403, 'Запрос с другого сайта отклонён');
    }
    if (method === 'GET' && assets.has(path) && (path !== '/sample.json' || publicSample)) {
      const [asset, type] = assets.get(path);
      res.setHeader('Content-Type', type + '; charset=utf-8');
      return res.end(await readFile(new URL('web/' + asset, import.meta.url)));
    }
    if (method === 'GET' && path === '/health') {
      if (pool) await pool.query('SELECT 1');
      return json(res, { ok: true });
    }
    const session = req.headers.cookie?.match(/(?:^|; )podcast=([a-f0-9]{48})(?:;|$)/)?.[1];
    if (method === 'POST' && path === '/api/session') {
      if (!session) res.setHeader('Set-Cookie', 'podcast=' + token() +
        '; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000' + (process.env.RENDER ? '; Secure' : ''));
      return json(res, { publicSample, roleSettings: true, hostColorSettings: true, entryRoleSettings: true, scriptImport: true });
    }
    requireThat(session, 401, 'Откройте приложение заново');
    if (method === 'GET' && path === '/api/scripts') {
      const states = pool ? (await pool.query('SELECT state FROM scripts WHERE (state->\'members\') ? $1', [session])).rows.map(row => row.state) : await load();
      return json(res, states.filter(state => memberOf(state, session)).map(({ id, name, members }) => ({ id, name, owner: isOwner(members[session]), canInvite: canManage(members[session]) })));
    }
    if (method === 'POST' && path === '/api/scripts') {
      const data = await body(req);
      requireThat(typeof data.name === 'string' && data.name.trim() && data.name.length <= 120, 400, 'Введите название сценария');
      requireThat(Number.isInteger(data.hosts) && data.hosts >= 1 && data.hosts <= palette.length, 400, 'Укажите от 1 до 8 ведущих');
      requireThat(Array.isArray(data.rows) && data.rows.length <= 500, 400, 'Нужен массив из максимум 500 элементов');
      const id = randomUUID();
      const state = await save(id, () => {
        requireThat(data.hostNames === undefined || (Array.isArray(data.hostNames) && data.hostNames.length === data.hosts),
          400, 'Проверьте имена ведущих');
        const hosts = palette.slice(0, data.hosts).map((color, i) => ({ color, name: hostName(data.hostNames?.[i] ?? '', i) }));
        const invites = [{ role: roles[1], key: token() }, { role: roles[3], key: token() }];
        const current = { id, name: data.name.trim(), hosts, invites, members: { [session]: { role: roles[0], host: 0 } },
          rows: data.rows.map(entry), version: 0, orderVersion: 0 };
        ensureHostInvites(current);
        if (data.role !== undefined) {
          requireThat(data.role !== 'viewer', 400, 'Выберите ведущего или редактора');
          assignRole(current, session, data.role);
        }
        return current;
      });
      return json(res, view(state, session), 201);
    }
    const match = path.match(/^\/api\/scripts\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/(join|actions|events|delete|invites))?$/);
    requireThat(match, 404, 'Страница не найдена');
    const [, id, command] = match;
    if (method === 'POST' && command === 'join') {
      const { key } = await body(req);
      const state = await save(id, current => {
        const invite = current?.invites.find(item => item.key === key);
        requireThat(invite, 404, 'Приглашение недействительно');
        const choice = invite.host ?? (invite.role === roles[1] ? 'editor' : 'viewer');
        if (assignRole(current, session, choice)) current.version++;
        ensureHostInvites(current);
        return current;
      });
      publish(state);
      return json(res, view(state, session));
    }
    if (method === 'POST' && command === 'invites') {
      const state = await save(id, current => {
        requireThat(canManage(memberOf(current, session)), 403, 'Нужны права ведущего или редактора');
        ensureHostInvites(current);
        return current;
      });
      return json(res, view(state, session));
    }
    if (method === 'POST' && command === 'delete') {
      await save(id, current => {
        const member = memberOf(current, session);
        requireThat(member, 404, 'Сценарий недоступен');
        requireThat(isOwner(member), 403, 'Сценарий может удалить только владелец');
        return null;
      });
      for (const stream of streams.get(id) || []) stream.deleted();
      return json(res, { deleted: true });
    }
    if (method === 'POST' && command === 'actions') {
      const data = await body(req);
      const state = await save(id, current => { apply(current, session, data); return current; });
      publish(state);
      return json(res, view(state, session));
    }
    requireThat(method === 'GET', 405, 'Метод недоступен');
    const state = await load(id);
    requireThat(memberOf(state, session), 404, 'Сценарий недоступен');
    if (!command) return json(res, view(state, session));
    requireThat(command === 'events', 404, 'Страница не найдена');
    if (!streams.has(id)) streams.set(id, new Set());
    let lastVersion = -1;
    const stream = { session, deleted() {
      if (!res.writableEnded) res.end('event: deleted\ndata: {}\n\n');
    }, send(current) {
      if (!current) return this.deleted();
      if (res.writableEnded) return;
      if (current.version <= lastVersion) return;
      lastVersion = current.version;
      res.write('data: ' + JSON.stringify(view(current, session)) + '\n\n');
    } };
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    streams.get(id).add(stream);
    stream.send(state);
    load(id).then(latest => { if (!res.destroyed) stream.send(latest); }).catch(() => res.end());
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 12000);
    res.on('close', () => {
      clearInterval(heartbeat);
      const clients = streams.get(id);
      clients.delete(stream);
      if (!clients.size) streams.delete(id);
    });
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) json(res, { error: error.status ? error.message : 'Ошибка сервера' }, error.status || 500);
    else res.end();
  }
}
if (import.meta.main) {
  const host = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
  http.createServer(handleRequest).listen(Number(process.env.PORT || 8080), host);
}
