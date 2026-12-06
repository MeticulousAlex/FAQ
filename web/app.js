const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const message = document.querySelector('#message');
let current, events, editing = false, expanded, connected = false, drag, toastTimer, pending = false;
let routeVersion = 0;
let syncTimer;
let publicSample = false;
const labels = { question: 'Вопрос', heading: 'Заголовок', subheading: 'Подзаголовок' };

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function button(label, action, className) {
  const node = element('button', label, className);
  node.type = 'button';
  node.onclick = action;
  return node;
}
async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
function notify(text) {
  clearTimeout(toastTimer);
  message.textContent = text;
  toastTimer = setTimeout(() => { message.textContent = ''; }, 4500);
}
function openDialog(content) {
  dialog.replaceChildren(content);
  if (!dialog.open) dialog.showModal();
}
function form(title, submitLabel, fields, submit) {
  const node = element('form');
  const error = element('div', '', 'form-error');
  error.setAttribute('role', 'alert');
  const actions = element('div', '', 'actions');
  const save = element('button', submitLabel, 'primary');
  actions.append(save, button('Отмена', () => dialog.close()));
  node.append(element('h2', title), ...fields, error, actions);
  node.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    error.textContent = '';
    try { await submit(); if (dialog.contains(node)) dialog.close(); }
    catch (failure) { error.textContent = failure.message; }
    finally { save.disabled = false; }
  };
  return node;
}
function field(name, input, className) {
  const label = element('label', name, className);
  label.append(input);
  return label;
}
function create(sample = false) {
  const name = element('input');
  name.required = true;
  name.maxLength = 120;
  name.value = sample ? 'Династия найма — Мария Шустова' : '';
  const count = element('input');
  Object.assign(count, { type: 'number', min: 1, max: 8, value: 2, required: true });
  const file = element('input');
  Object.assign(file, { type: 'file', accept: '.json,application/json' });
  openDialog(form('Новый сценарий', 'Создать', [
    field('Название', name), field('Количество ведущих', count),
    field('Импорт вопросов из JSON (необязательно)', file)
  ], async () => {
    let rows = [];
    if (file.files.length) {
      if (file.files[0].size >= 1000000) throw Error('Размер файла должен быть меньше 1 МБ');
      try { rows = JSON.parse(await file.files[0].text()); }
      catch { throw Error('Файл содержит некорректный JSON'); }
    } else if (sample) {
      rows = await fetch('/sample.json').then(response => response.json());
    }
    const state = await api('scripts', { name: name.value, hosts: Number(count.value), rows });
    location.hash = state.id;
  }));
}
function invites(state) {
  const content = element('section');
  content.append(element('h2', 'Приглашения'));
  for (const invite of state.invites) {
    const row = element('label', invite.host == null ? invite.role : state.hosts[invite.host].name);
    const line = element('div', '', 'invite');
    const input = element('input');
    input.readOnly = true;
    input.value = location.origin + '/#' + state.id + '/' + invite.key;
    line.append(input, button('Копировать', async () => {
      try { await navigator.clipboard.writeText(input.value); notify('Ссылка скопирована'); }
      catch { input.focus(); input.select(); }
    }));
    row.append(line);
    content.append(row);
  }
  content.append(button('Готово', () => dialog.close(), 'primary'));
  openDialog(content);
}
async function home(generation) {
  const scripts = await api('scripts');
  if (generation !== routeVersion) return;
  const hero = element('header', '', 'hero');
  const plus = button('+', () => create(), 'plus primary');
  plus.setAttribute('aria-label', 'Создать сценарий');
  hero.append(element('h1', 'Факью.', 'app-name'), plus);
  const title = element('div', '', 'section-head');
  title.append(element('h2', 'Сценарии'));
  if (publicSample) title.append(button('Открыть пример', () => create(true)));
  app.replaceChildren(hero, title);
  if (!scripts.length) app.append(element('p', 'Здесь появятся сохранённые сценарии.', 'muted'));
  for (const script of scripts) {
    const row = element('div', '', 'saved');
    row.append(button(script.name, () => { location.hash = script.id; }, 'name'));
    if (script.owner) row.append(button('Приглашения', async () => {
      try { invites(await api('scripts/' + script.id)); } catch (error) { notify(error.message); }
    }));
    app.append(row);
  }
}
function refresh(state) {
  if (!current || current.id !== state.id || state.version <= current.version) return;
  current = state;
  if (!drag) render();
}
async function action(data) {
  if (pending) throw Error('Дождитесь сохранения предыдущего изменения');
  pending = true;
  try { refresh(await api('scripts/' + current.id + '/actions', data)); }
  finally { pending = false; }
}
function edit(type, row) {
  const text = element('textarea', row?.text || '');
  text.required = true;
  text.maxLength = 4000;
  const important = element('input');
  important.type = 'checkbox';
  important.checked = row?.important || false;
  const fields = [field('Текст', text)];
  if (type === 'question') fields.push(field('Важный вопрос', important, 'check'));
  openDialog(form(row ? 'Изменить текст' : labels[type], 'Сохранить', fields, () => {
    const values = { type, text: text.value, important: important.checked };
    return action(row ? { action: 'edit', id: row.id, rev: row.rev, row: values } : { action: 'add', row: values });
  }));
}
function run(data) { action(data).catch(error => notify(error.message)); }

function targetAt(y) {
  return [...document.querySelectorAll('.row')].find(row => {
    const bounds = row.getBoundingClientRect();
    return y < bounds.top + bounds.height / 2;
  });
}
function dragHandle(row) {
  const handle = button('↕', null, 'handle');
  handle.setAttribute('aria-label', 'Переместить элемент');
  handle.onkeydown = event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const index = current.rows.findIndex(item => item.id === row.id);
    if (event.key === 'ArrowUp' && index === 0) return;
    if (event.key === 'ArrowDown' && index === current.rows.length - 1) return;
    const before = current.rows[index + (event.key === 'ArrowUp' ? -1 : 2)]?.id ?? null;
    run({ action: 'move', id: row.id, before, orderVersion: current.orderVersion });
  };
  handle.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    handle.setPointerCapture(event.pointerId);
    drag = { start: event.clientY, orderVersion: current.orderVersion };
  };
  handle.onpointermove = event => {
    if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
    if (event.clientY < 130) window.scrollBy(0, -14);
    if (event.clientY > window.innerHeight - 55) window.scrollBy(0, 14);
    document.querySelector('.drop')?.classList.remove('drop');
    (targetAt(event.clientY) || document.querySelector('.drop-end'))?.classList.add('drop');
  };
  handle.onpointercancel = () => { drag = undefined; render(); };
  handle.onpointerup = event => {
    if (!drag) return;
    const { start, orderVersion } = drag;
    const before = targetAt(event.clientY)?.dataset.id ?? null;
    drag = undefined;
    render();
    if (Math.abs(event.clientY - start) > 5 && before !== row.id) {
      run({ action: 'move', id: row.id, before, orderVersion });
    }
  };
  return handle;
}
function render() {
  const { rows, member, hosts, name } = current;
  const canEdit = ['Владелец', 'Редактор'].includes(member.role);
  const top = element('header', '', 'top');
  const toolbar = element('div', '', 'toolbar');
  toolbar.append(button('← Сценарии', () => { location.hash = ''; }));
  if (current.invites) toolbar.append(button('Приглашения', () => invites(current)));
  if (canEdit) toolbar.append(button(editing ? 'Готово' : 'Редактировать', () => {
    editing = !editing;
    expanded = undefined;
    render();
  }, editing ? 'primary' : undefined));
  const people = element('div', '', 'hosts');
  hosts.forEach((host, index) => {
    const chip = element('span', host.name + (member.host === index ? ' · вы' : ''), 'host');
    chip.style.setProperty('--host', host.color);
    people.append(chip);
  });
  people.append(element('span', connected ? 'В сети' : 'Подключение…', 'connection'));
  top.append(toolbar, element('h1', name), people);
  if (editing) {
    const actions = element('div', '', 'hosts');
    Object.entries(labels).forEach(([type, label]) => actions.append(button('+ ' + label, () => edit(type))));
    top.append(actions);
  }
  const list = element('div', '', 'rows');
  for (const row of rows) {
    const item = element('section', '', 'row ' + row.type + (row.host != null ? ' claimed' : ''));
    item.dataset.id = row.id;
    const mine = member.host != null && member.host === row.host;
    const text = button('', () => {
      expanded = expanded === row.id ? undefined : row.id;
      render();
    }, 'text');
    text.setAttribute('aria-expanded', String(expanded === row.id));
    if (row.important) {
      const star = element('span', '★', 'star');
      star.setAttribute('aria-label', 'Важный вопрос');
      text.append(star);
    }
    text.append(document.createTextNode(row.text));
    if (row.host != null) {
      item.style.setProperty('--host', hosts[row.host].color);
      text.append(element('span', hosts[row.host].name, 'badge'));
    }
    item.append(text);
    if (editing) item.append(dragHandle(row));
    if (expanded === row.id) {
      const actions = element('div', '', 'actions');
      if (!editing && row.type === 'question' && member.host != null && (row.host == null || mine)) {
        const claim = button(mine ? '✓ Снять закрепление' : '✓ Закрепить за собой',
          () => run({ action: 'claim', id: row.id, claim: !mine }), 'primary');
        claim.setAttribute('aria-pressed', String(mine));
        actions.append(claim);
      }
      if (canEdit) actions.append(button('Изменить текст', () => edit(row.type, row)));
      if (actions.childElementCount) item.append(actions);
    }
    list.append(item);
  }
  if (!rows.length) list.append(element('p', 'Сценарий пока пуст.', 'muted'));
  list.append(element('div', '', 'drop-end'));
  const position = window.scrollY;
  app.replaceChildren(top, list);
  window.scrollTo(0, position);
}
async function route() {
  const generation = ++routeVersion;
  events?.close();
  clearInterval(syncTimer);
  current = undefined;
  connected = editing = false;
  expanded = drag = undefined;
  if (dialog.open) dialog.close();
  window.scrollTo(0, 0);
  const [id, key] = location.hash.slice(1).split('/');
  try {
    if (!id) return await home(generation);
    const state = key ? await api('scripts/' + id + '/join', { key }) : await api('scripts/' + id);
    if (generation !== routeVersion) return;
    if (key) history.replaceState(null, '', '#' + id);
    current = state;
    render();
    events = new EventSource('/api/scripts/' + id + '/events');
    events.onmessage = event => {
      if (generation !== routeVersion) return;
      connected = true;
      refresh(JSON.parse(event.data));
      const status = app.querySelector('.connection');
      if (status) status.textContent = 'В сети';
    };
    events.onerror = () => {
      if (generation !== routeVersion) return;
      connected = false;
      const status = app.querySelector('.connection');
      if (status) status.textContent = 'Подключение…';
    };
    syncTimer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const snapshot = await api('scripts/' + id);
        if (generation === routeVersion) refresh(snapshot);
      } catch {
        // EventSource handles reconnects; the current script remains readable.
      }
    }, 120000);
  } catch (error) {
    if (generation === routeVersion) app.replaceChildren(element('p', error.message, 'muted'),
      button('К сценариям', () => { if (location.hash) location.hash = ''; else route(); }));
  }
}
api('session', {}).then(settings => {
  publicSample = settings.publicSample;
  addEventListener('hashchange', route);
  route();
}).catch(() => {
  app.append(element('p', 'Не удалось подключиться к серверу.', 'muted'),
    button('Повторить', () => location.reload()));
});
