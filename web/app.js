const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const message = document.querySelector('#message');
let current, events, editing = false, expanded, connected = false, drag, toastTimer, pending = false;
let routeVersion = 0;
let syncTimer;
let roleSettings = false;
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
// Material Icons by Google, Apache-2.0.
const iconPaths = {
  trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6zm13-15h-3.5l-1-1h-5l-1 1H5v2h14z',
  back: 'M20 12v-1H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z',
  invite: 'M15 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zM6 10V7H4v3H1v2h3v3h2v-3h3v-2zm9 4c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  upload: 'M5 20h14v-2H5v2zM5 9h4v6h6V9h4l-7-7-7 7z',
  done: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  grip: 'M11 18c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm6 12c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z'
};
function iconButton(icon, label, action, className = '') {
  const node = button('', action, ('icon-button ' + className).trim());
  node.setAttribute('aria-label', label);
  node.title = label;
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', iconPaths[icon]);
  svg.append(path);
  node.append(svg);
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
function form(title, submitLabel, fields, submit, destructive = false) {
  const node = element('form');
  const error = element('div', '', 'form-error');
  error.setAttribute('role', 'alert');
  const actions = element('div', '', 'actions form-actions');
  const save = element('button', submitLabel, destructive ? 'danger' : 'primary');
  const cancel = button('Отмена', () => dialog.close());
  if (destructive) cancel.autofocus = true;
  actions.append(cancel, save);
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
function roleChoices(select, names, selection) {
  const options = [element('option', 'Редактор')];
  options[0].value = 'editor';
  names.forEach((name, index) => {
    const option = element('option', name.trim() || 'Ведущий №' + (index + 1));
    option.value = String(index);
    options.push(option);
  });
  select.replaceChildren(...options);
  select.value = options.some(option => option.value === selection) ? selection : 'editor';
}
function roleValue(select) {
  return select.value === 'editor' ? 'editor' : Number(select.value);
}
function hostNameInput(name, index) {
  const input = element('input');
  input.value = name;
  input.placeholder = 'Ведущий №' + (index + 1);
  input.maxLength = 50;
  return input;
}
function scenarioSettings() {
  const { hosts, member } = current;
  const role = element('select');
  const inputs = hosts.map((host, index) => hostNameInput(host.name, index));
  const names = () => inputs.map(input => input.value);
  const fields = [field('Моя роль', role)];
  roleChoices(role, names(), member.host == null ? 'editor' : String(member.host));
  if (member.canEdit || member.owner) {
    inputs.forEach((input, index) => {
      input.oninput = () => roleChoices(role, names(), role.value);
      fields.push(field('Имя ведущего №' + (index + 1), input));
    });
  }
  openDialog(form('Настройки сценария', 'Сохранить', fields, () => action({
    action: 'settings', role: roleValue(role),
    ...(member.canEdit || member.owner ? { hostNames: names() } : {})
  })));
}
function create() {
  const name = element('input');
  name.required = true;
  name.maxLength = 120;
  const count = element('input');
  Object.assign(count, { type: 'range', min: 1, max: 4, step: 1, value: 2 });
  count.id = 'host-count';
  const hostTitle = element('label', 'Количество ведущих');
  hostTitle.htmlFor = count.id;
  const selector = element('div', '', 'host-count');
  const ticks = element('div', '', 'range-ticks');
  for (const value of [1, 2, 3, 4]) {
    const tick = button(String(value), () => {
      count.value = value;
      updateCount();
    });
    tick.setAttribute('aria-label', 'Количество ведущих: ' + value);
    ticks.append(tick);
  }
  const namesGroup = element('div', '', 'host-names');
  const hostInputs = Array.from({ length: 4 }, (_, i) => hostNameInput('', i));
  const role = element('select');
  const activeInputs = () => hostInputs.slice(0, Number(count.value));
  for (const input of hostInputs) {
    input.oninput = () => roleChoices(role, activeInputs().map(item => item.value), role.value);
  }
  function updateCount() {
    ticks.querySelectorAll('button').forEach(tick => tick.setAttribute('aria-pressed', String(tick.textContent === count.value)));
    namesGroup.replaceChildren(...activeInputs().map((input, index) => field('Имя ведущего №' + (index + 1), input)));
    roleChoices(role, activeInputs().map(input => input.value), role.value || '0');
  }
  count.oninput = updateCount;
  updateCount();
  selector.append(hostTitle, count, ticks);
  const file = element('input');
  Object.assign(file, { type: 'file', accept: '.json,application/json', hidden: true });
  const fileName = element('span', '', 'file-name');
  fileName.setAttribute('aria-live', 'polite');
  const upload = element('div', '', 'import-field');
  upload.append(element('span', 'Импорт вопросов'), iconButton('upload', 'Выбрать JSON-файл', () => file.click()), file, fileName);
  file.onchange = () => { fileName.textContent = file.files[0]?.name || ''; };
  openDialog(form('Новый сценарий', 'Создать', [field('Название', name), selector, ...(roleSettings ? [namesGroup, field('Моя роль', role)] : []), upload
  ], async () => {
    let rows = [];
    if (file.files.length) {
      if (file.files[0].size >= 1000000) throw Error('Размер файла должен быть меньше 1 МБ');
      try { rows = JSON.parse(await file.files[0].text()); }
      catch { throw Error('Файл содержит некорректный JSON'); }
    }
    const state = await api('scripts', {
      name: name.value, hosts: Number(count.value), rows,
      ...(roleSettings ? { hostNames: activeInputs().map(input => input.value), role: roleValue(role) } : {})
    });
    location.hash = state.id;
  }));
}
function openInvitation() {
  const input = element('input');
  input.type = 'url';
  input.required = true;
  openDialog(form('Открыть приглашение', 'Открыть', [field('Ссылка', input)], () => {
    const url = new URL(input.value);
    if (url.origin !== location.origin || url.pathname !== '/' ||
        !/^#[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/[a-f0-9]{48}$/.test(url.hash)) {
      throw Error('Вставьте ссылку приглашения на этом сервере');
    }
    location.hash = url.hash;
  }));
}
function confirmDeletion(title, description, submit) {
  openDialog(form(title, 'Удалить', [element('p', description, 'muted')], submit, true));
}
function deleteScript(script) {
  confirmDeletion('Удалить сценарий?', '«' + script.name + '» и все его вопросы будут удалены.', async () => {
    await api('scripts/' + script.id + '/delete', {});
    if (location.hash) location.hash = '';
    else await route();
  });
}
function invites(state) {
  const content = element('section');
  content.append(element('h2', 'Приглашения'));
  for (const invite of state.invites || []) {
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
  const glass = element('div', '', 'hero-glass');
  glass.setAttribute('aria-hidden', 'true');
  const orbit = element('div', '', 'hero-orbit');
  orbit.append(element('i'), element('i'));
  glass.append(orbit);
  hero.append(glass, element('h1', 'Факью.', 'app-name'), plus);
  const title = element('div', '', 'section-head');
  title.append(element('h2', 'Сценарии'), button('Открыть приглашение', openInvitation));
  app.replaceChildren(hero, title);
  if (!scripts.length) {
    const empty = element('section', '', 'empty');
    empty.append(element('p', 'Сохранённых сценариев пока нет.', 'muted'),
      button('Создать сценарий', () => create(), 'primary'));
    app.append(empty);
  }
  for (const script of scripts) {
    const row = element('div', '', 'saved');
    const open = button(script.name, () => { location.hash = script.id; }, 'name');
    open.title = script.name;
    row.append(open);
    if (script.canInvite ?? script.owner) row.append(iconButton('invite', 'Приглашения', async () => {
      try { invites(await api('scripts/' + script.id + (roleSettings ? '/invites' : ''), roleSettings ? {} : undefined)); } catch (error) { notify(error.message); }
    }));
    if (script.owner) row.append(iconButton('trash', 'Удалить сценарий', () => deleteScript(script), 'delete-icon'));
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

function dragFrame() {
  const state = drag;
  if (!state?.ghost) return;
  const edge = 72;
  const speed = state.y < edge ? (state.y - edge) * .28 :
    state.y > window.innerHeight - edge ? (state.y - window.innerHeight + edge) * .28 : 0;
  if (speed) window.scrollBy(0, speed);
  state.ghost.style.transform = 'translate(' + state.left + 'px,' + (state.y - state.offset) + 'px)';
  const target = state.items.find(item => {
    const bounds = item.getBoundingClientRect();
    return state.y < bounds.top + bounds.height / 2;
  });
  const next = target?.dataset.id ?? null;
  const bounds = (target || state.items.at(-1) || state.source).getBoundingClientRect();
  state.guide.style.transform = 'translate(' + bounds.left + 'px,' + (target ? bounds.top - 5 : bounds.bottom + 5) + 'px)';
  state.guide.style.width = bounds.width + 'px';
  state.before = next;
  state.frame = requestAnimationFrame(dragFrame);
}
function endDrag(commit = false) {
  if (!drag) return;
  const { source, ghost, guide, frame, before, orderVersion, version, id, originalNext } = drag;
  drag = undefined;
  cancelAnimationFrame(frame);
  source.classList.remove('drag-source');
  ghost?.remove();
  guide?.remove();
  if (!current || !source.isConnected) return;
  if (version !== current.version) render();
  if (commit && ghost && before !== originalNext) run({ action: 'move', id, before, orderVersion });
}
function dragHandle(row) {
  const handle = iconButton('grip', 'Переместить элемент', null, 'handle');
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
    if (event.button !== 0 || drag || pending) return;
    const source = handle.closest('.row');
    const bounds = source.getBoundingClientRect();
    handle.setPointerCapture(event.pointerId);
    drag = {
      pointer: event.pointerId, id: row.id, source, start: event.clientY, y: event.clientY,
      left: bounds.left, offset: event.clientY - bounds.top, width: bounds.width,
      originalNext: source.nextElementSibling?.dataset.id ?? null,
      orderVersion: current.orderVersion, version: current.version
    };
  };
  handle.onpointermove = event => {
    if (drag?.pointer !== event.pointerId) return;
    drag.y = event.clientY;
    if (drag.ghost || Math.abs(drag.y - drag.start) < 6) return;
    const ghost = drag.source.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.style.width = drag.width + 'px';
    drag.ghost = ghost;
    drag.guide = element('div', '', 'drop-guide');
    drag.source.classList.add('drag-source');
    drag.items = [...drag.source.parentElement.children].filter(item => item.matches('.row') && item !== drag.source);
    document.body.append(ghost, drag.guide);
    dragFrame();
  };
  handle.onpointerup = event => {
    if (drag?.pointer !== event.pointerId) return;
    drag.y = event.clientY;
    cancelAnimationFrame(drag.frame);
    if (drag.ghost) dragFrame();
    endDrag(true);
  };
  handle.onpointercancel = handle.onlostpointercapture = event => {
    if (drag?.pointer === event.pointerId) endDrag();
  };
  return handle;
}
addEventListener('keydown', event => { if (event.key === 'Escape') endDrag(); });
function render() {
  const { rows, member, hosts, name } = current;
  const canEdit = member.canEdit ?? ['Владелец', 'Редактор'].includes(member.role);
  const canManage = member.canManage ?? canEdit;
  if (!canManage) editing = false;
  const top = element('header', '', 'top');
  const toolbar = element('div', '', 'toolbar');
  toolbar.append(iconButton('back', 'К сценариям', () => { location.hash = ''; }));
  if (current.invites) toolbar.append(iconButton('invite', 'Приглашения', async () => {
    try { invites(await api('scripts/' + current.id + (roleSettings ? '/invites' : ''), roleSettings ? {} : undefined)); } catch (error) { notify(error.message); }
  }));
  if (canManage) toolbar.append(iconButton(editing ? 'done' : 'edit', editing ? 'Завершить редактирование' : 'Редактировать', () => {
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
  const connection = element('span', connected ? 'В сети' : 'Подключение…', 'connection');
  connection.dataset.online = String(connected);
  if (member.host == null) people.append(element('span', member.role + ' · вы', 'host'));
  people.append(connection);
  const title = element('h1', name);
  top.append(toolbar, title, people);
  if (editing) {
    const actions = element('div', '', 'hosts');
    if (roleSettings) actions.append(button('Настройки сценария', scenarioSettings));
    if (canEdit) Object.entries(labels).forEach(([type, label]) => actions.append(button('+ ' + label, () => edit(type))));
    top.append(actions);
  }
  const list = element('div', '', 'rows');
  for (const row of rows) {
    const item = element('section', '', 'row ' + row.type + (row.host != null ? ' claimed' : ''));
    item.dataset.id = row.id;
    const mine = row.mine ?? (member.host != null && member.host === row.host);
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
      text.setAttribute('aria-label', row.text + ' · ' + hosts[row.host].name);
    }
    if (editing && canEdit) item.append(dragHandle(row));
    item.append(text);
    if (expanded === row.id) {
      const actions = element('div', '', 'actions');
      if (!editing && row.type === 'question' && member.host != null && (row.host == null || mine)) {
        const claim = button(mine ? '✓ Снять закрепление' : '✓ Закрепить за собой',
          () => run({ action: 'claim', id: row.id, claim: !mine }), 'primary');
        claim.setAttribute('aria-pressed', String(mine));
        actions.append(claim);
      }
      if (canEdit) actions.append(iconButton('edit', 'Изменить текст', () => edit(row.type, row)));
      if (canEdit && row.type === 'question') {
        actions.append(iconButton('trash', 'Удалить вопрос', () => confirmDeletion('Удалить вопрос?', row.text,
          () => action({ action: 'delete-question', id: row.id, rev: row.rev })), 'delete-icon'));
      }
      if (actions.childElementCount) item.append(actions);
    }
    list.append(item);
  }
  if (!rows.length) list.append(element('p', 'Сценарий пока пуст.', 'muted'));
  const position = window.scrollY;
  app.replaceChildren(top, list);
  window.scrollTo(0, position);
}
async function route() {
  const generation = ++routeVersion;
  events?.close();
  clearInterval(syncTimer);
  current = undefined;
  endDrag();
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
    events.addEventListener('deleted', () => {
      if (generation !== routeVersion) return;
      events.close();
      if (dialog.open) dialog.close();
      location.hash = '';
      notify('Сценарий удалён');
    });
    events.onmessage = event => {
      if (generation !== routeVersion) return;
      connected = true;
      refresh(JSON.parse(event.data));
      const status = app.querySelector('.connection');
      if (status) { status.textContent = 'В сети'; status.dataset.online = 'true'; }
    };
    events.onerror = () => {
      if (generation !== routeVersion) return;
      connected = false;
      const status = app.querySelector('.connection');
      if (status) { status.textContent = 'Подключение…'; status.dataset.online = 'false'; }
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
  roleSettings = settings.roleSettings === true;
  addEventListener('hashchange', route);
  route();
}).catch(() => {
  app.append(element('p', 'Не удалось подключиться к серверу.', 'muted'),
    button('Повторить', () => location.reload()));
});
