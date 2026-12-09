const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const message = document.querySelector('#message');
let current, events, editing = false, expanded, connected = false, drag, toastTimer, pending = false;
let routeVersion = 0;
let syncTimer;
let roleSettings = false;
let entryRoleSettings = false;
let scriptImport = false;
let hostColorSettings = false;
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
  psychology: 'M240-80v-172q-57-52-88.5-121.5T120-520q0-150 105-255t255-105q125 0 221.5 73.5T827-615l52 205q5 19-7 34.5T840-360h-80v120q0 33-23.5 56.5T680-160h-80v80h-80v-160h160v-200h108l-38-155q-23-91-98-148t-172-57q-116 0-198 81t-82 197q0 60 24.5 114t69.5 96l26 24v208h-80Zm254-360Zm-54 80h80l6-50q8-3 14.5-7t11.5-9l46 20 40-68-40-30q2-8 2-16t-2-16l40-30-40-68-46 20q-5-5-11.5-9t-14.5-7l-6-50h-80l-6 50q-8 3-14.5 7t-11.5 9l-46-20-40 68 40 30q-2 8-2 16t2 16l-40 30 40 68 46-20q5 5 11.5 9t14.5 7l6 50Zm-2.5-117.5Q420-495 420-520t17.5-42.5Q455-580 480-580t42.5 17.5Q540-545 540-520t-17.5 42.5Q505-460 480-460t-42.5-17.5Z',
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
  svg.setAttribute('viewBox', icon === 'psychology' ? '0 -960 960 960' : '0 0 24 24');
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
function hueOf(color) {
  const [red, green, blue] = color.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  const high = Math.max(red, green, blue);
  const delta = high - Math.min(red, green, blue);
  if (!delta) return 0;
  const sector = high === red ? (green - blue) / delta :
    high === green ? 2 + (blue - red) / delta : 4 + (red - green) / delta;
  return Math.round((sector * 60 + 360) % 360);
}
function paletteColor(hue) {
  const saturation = .75;
  const lightness = .62;
  const spread = saturation * Math.min(lightness, 1 - lightness);
  return '#' + [0, 8, 4].map(phase => {
    const k = (phase + hue / 30) % 12;
    const channel = lightness - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(channel * 255).toString(16).padStart(2, '0');
  }).join('');
}
function hostColorControl(host, index) {
  const container = element('div', '', 'host-palette');
  const slider = element('input', '', 'hue-slider');
  Object.assign(slider, { type: 'range', min: 0, max: 359, step: 1, value: hueOf(host.color), hidden: true });
  slider.id = 'host-hue-' + index;
  slider.setAttribute('aria-label', 'Оттенок · ' + host.name);
  const swatch = button('', () => {
    slider.hidden = !slider.hidden;
    container.classList.toggle('palette-open', !slider.hidden);
    swatch.setAttribute('aria-expanded', String(!slider.hidden));
    if (!slider.hidden) slider.focus();
  }, 'color-swatch');
  swatch.setAttribute('aria-label', 'Изменить цвет · ' + host.name);
  swatch.setAttribute('aria-controls', slider.id);
  swatch.setAttribute('aria-expanded', 'false');
  const selection = { host: index, color: host.color };
  const paint = () => {
    swatch.style.setProperty('--swatch', selection.color);
    slider.style.setProperty('--swatch', selection.color);
    slider.setAttribute('aria-valuetext', selection.color);
  };
  slider.oninput = () => { selection.color = paletteColor(Number(slider.value)); paint(); };
  paint();
  container.append(swatch, slider);
  return { container, selection };
}
function roleSettingsDialog() {
  const { hosts, member } = current;
  const role = element('select');
  const inputs = hosts.map((host, index) => hostNameInput(host.name, index));
  const names = () => inputs.map(input => input.value);
  const currentRole = member.host == null ? 'editor' : String(member.host);
  roleChoices(role, names(), currentRole);
  const fields = [field('Моя роль', role)];
  const canEditNames = member.canEdit || member.owner;
  const colors = [];
  hosts.forEach((host, index) => {
    const canChangeColor = hostColorSettings && (canEditNames || member.host === index);
    if (!canEditNames && !canChangeColor) return;
    const controls = element('div', '', 'host-settings');
    if (canEditNames) {
      const input = inputs[index];
      input.oninput = () => roleChoices(role, names(), role.value);
      input.setAttribute('aria-label', 'Имя ведущего №' + (index + 1));
      controls.append(input);
    } else controls.append(element('span', host.name));
    if (canChangeColor) {
      const { container, selection } = hostColorControl(host, index);
      controls.append(container);
      colors.push(selection);
    }
    fields.push(controls);
  });
  openDialog(form('Роли и цвета', 'Сохранить', fields, () => {
    const hostColors = colors.filter(({ host, color }) => color !== hosts[host].color);
    const namesChanged = canEditNames && inputs.some((input, index) => input.value !== hosts[index].name);
    if (role.value === currentRole && !namesChanged && !hostColors.length) return;
    return action({
      action: 'settings',
      ...(role.value !== currentRole ? { role: roleValue(role) } : {}),
      ...(namesChanged ? { hostNames: names() } : {}),
      ...(hostColors.length ? { hostColors } : {})
    });
  }));
}
async function readImport(file) {
  if (file.size >= 1000000) throw Error('Размер файла должен быть меньше 1 МБ');
  try { return JSON.parse(await file.text()); }
  catch { throw Error('Файл содержит некорректный JSON'); }
}
function importIntoScenario() {
  const version = current.version;
  const input = element('input');
  Object.assign(input, { type: 'file', accept: '.json,application/json', required: true });
  const note = element('p', 'Совпадающие элементы сохранят закрепления. Элементы, которых нет в файле, будут удалены.', 'muted');
  openDialog(form('Импорт сценария', 'Импортировать', [field('Файл JSON', input), note], async () => {
    const rows = await readImport(input.files[0]);
    await action({ action: 'import', rows, version });
  }));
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
    const rows = file.files.length ? await readImport(file.files[0]) : [];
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
function heroGlass() {
  const glass = element('div', '', 'hero-glass');
  glass.setAttribute('aria-hidden', 'true');
  const orbit = element('div', '', 'hero-orbit');
  orbit.append(element('i'), element('i'));
  glass.append(orbit);
  return glass;
}
function animateRoleCloud(stage, canvas, buttons) {
  const ink = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const rows = Math.ceil(buttons.length / 2);
  const diameters = [1, .77, .70, .91, .86, .73, .75, .94, .81, .71];
  const particles = Array.from({ length: 240 }, (_, index) => ({
    x: Math.random(), y: Math.random(), depth: Math.random(),
    phase: index * 2.39996, size: .45 + Math.random() * 1.15
  }));
  let pointer;
  let frame;
  let previous = -Infinity;
  let previousSize = '';
  stage.addEventListener('pointermove', event => {
    const bounds = stage.getBoundingClientRect();
    pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  });
  const resetPointer = () => { pointer = undefined; };
  stage.addEventListener('pointerleave', resetPointer);
  stage.addEventListener('pointercancel', resetPointer);
  stage.addEventListener('pointerup', event => { if (event.pointerType === 'touch') resetPointer(); });

  function paint(time) {
    frame = requestAnimationFrame(paint);
    if (document.hidden || time - previous < 32) return;
    previous = time;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(devicePixelRatio || 1, 2);
    const size = [width, height, scale].join(':');
    if (size !== previousSize) {
      previousSize = size;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      buttons.forEach((control, index) => {
        const row = Math.floor(index / 2);
        const side = index % 2;
        const diameter = Math.min(width * .32, height / rows * .78, 136) * diameters[index % diameters.length];
        const lastSingle = index === buttons.length - 1 && !side;
        const x = width * (lastSingle ? .43 : side ? .72 + .045 * Math.sin(row + 1) : .27 + .05 * Math.cos(row + 1));
        const y = height * ((row + (side ? .64 : .43)) / rows);
        control.style.setProperty('--diameter', diameter + 'px');
        control.style.left = x + 'px';
        control.style.top = y + 'px';
      });
    } else if (reduceMotion.matches) return;
    if (!ink) return;
    const phase = reduceMotion.matches ? 0 : time / 1800;
    ink.setTransform(scale, 0, 0, scale, 0, 0);
    ink.clearRect(0, 0, width, height);
    for (const particle of particles) {
      const sway = phase * (.25 + particle.depth * .55) + particle.phase;
      let x = particle.x * width + Math.sin(sway) * (8 + 14 * particle.depth);
      let y = particle.y * height + Math.cos(sway * .76) * (11 + 16 * particle.depth);
      if (pointer && !reduceMotion.matches) {
        const dx = x - pointer.x;
        const dy = y - pointer.y;
        const force = Math.max(0, 1 - Math.hypot(dx, dy) / 105) * .52;
        x += dx * force;
        y += dy * force;
      }
      const depth = .56 + particle.depth * .83 + Math.sin(sway * .68) * .14;
      const opacity = .28 + particle.depth * .48 + Math.sin(sway) * .1;
      ink.fillStyle = 'rgba(255, 143, 75,' + opacity + ')';
      ink.beginPath();
      ink.arc(x, y, particle.size * depth, 0, 2 * Math.PI);
      ink.fill();
    }
  }
  paint(performance.now());
  return () => cancelAnimationFrame(frame);
}

function chooseEntryRole(state) {
  return new Promise(resolve => {
    const screen = element('section', '', 'entry-roles');
    const stage = element('div', '', 'role-cloud');
    const canvas = element('canvas', '', 'cloud-particles');
    canvas.setAttribute('aria-hidden', 'true');
    const options = [...state.hosts.map((host, index) => ({ name: host.name, role: index })),
      { name: 'Редактор', role: 'editor' }, { name: 'Зритель', role: 'viewer' }];
    for (let index = options.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [options[index], options[other]] = [options[other], options[index]];
    }
    let stop = () => {};
    function finish(role) {
      removeEventListener('hashchange', leave);
      stop();
      resolve(role);
    }
    function leave() { finish(undefined); }
    const leaves = options.map(({ name, role }) => button(name, () => finish(role), 'role-bubble'));
    stage.style.setProperty("--cloud-height", Math.max(320, Math.ceil(options.length / 2) * 112) + "px");
    stage.append(canvas, ...leaves);
    screen.append(iconButton('back', 'К сценариям', () => { leave(); location.hash = ''; }, 'entry-back'),
      element('h1', 'Выберите роль'), stage);
    app.replaceChildren(screen);
    stop = animateRoleCloud(stage, canvas, leaves);
    addEventListener('hashchange', leave);
  });
}
async function home(generation) {
  const scripts = await api('scripts');
  if (generation !== routeVersion) return;
  const hero = element('header', '', 'hero');
  const plus = button('+', () => create(), 'plus primary');
  plus.setAttribute('aria-label', 'Создать сценарий');
  hero.append(heroGlass(), element('h1', 'Факью.', 'app-name'), plus);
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
function swipeQuestion(card, text, row, mine, hostColor) {
  const hint = element('div', mine ? 'Снять' : 'Закрепить', 'swipe-hint');
  hint.setAttribute('aria-hidden', 'true');
  card.prepend(hint);
  card.classList.add('swipe-enabled');
  card.style.setProperty('--swipe-host', hostColor);
  const description = element('span', mine ? 'Смахните вправо, чтобы снять закрепление' : 'Смахните вправо, чтобы закрепить за собой', 'sr-only');
  description.id = 'swipe-' + row.id;
  text.setAttribute('aria-describedby', description.id);
  text.setAttribute('aria-keyshortcuts', 'ArrowRight');
  card.append(description);

  let gesture;
  let suppressClick = false;
  const toggle = () => {
    if (!pending) run({ action: 'claim', id: row.id, claim: !mine });
  };
  text.addEventListener('keydown', event => {
    if (event.key !== 'ArrowRight' || event.repeat) return;
    event.preventDefault();
    toggle();
  });
  card.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  card.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || pending) return;
    suppressClick = false;
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      threshold: Math.max(68, Math.min(94, card.clientWidth * .24))
    };
  });
  card.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.active) {
      if (dy > 10 && dy > Math.abs(dx) || dx < -10) { gesture = undefined; return; }
      if (dx < 12 || dx < dy * 1.25) return;
      gesture.active = true;
      suppressClick = true;
      card.setPointerCapture(event.pointerId);
      card.classList.add('swiping');
    }
    const position = Math.max(0, Math.min(118, dx));
    card.style.setProperty('--swipe-x', position + 'px');
    const ready = dx >= gesture.threshold;
    card.classList.toggle('swipe-ready', ready);
    if (ready && !gesture.hapticSent) {
      gesture.hapticSent = true;
      window.FaqHaptics?.swipeThreshold();
    }
  });
  function finish(event, commit) {
    if (gesture?.id !== event.pointerId) return;
    const completed = gesture.active && commit && event.clientX - gesture.x >= gesture.threshold;
    gesture = undefined;
    card.classList.remove('swiping', 'swipe-ready');
    card.style.removeProperty('--swipe-x');
    if (completed) toggle();
  }
  card.addEventListener('pointerup', event => finish(event, true));
  card.addEventListener('pointercancel', event => finish(event, false));
  card.addEventListener('lostpointercapture', event => {
    if (event.target === card) finish(event, false);
  });
}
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
  if (scriptImport && canEdit) toolbar.append(iconButton('upload', 'Импорт сценария', importIntoScenario));
  if (roleSettings && canManage) toolbar.append(iconButton('psychology', 'Настройки прав', roleSettingsDialog));
  if (canEdit) toolbar.append(iconButton(editing ? 'done' : 'edit', editing ? 'Завершить редактирование' : 'Редактировать', () => {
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
    let lane = item;
    if (row.type === 'question') {
      lane = element('div', '', 'question-lane');
      item.append(lane);
      const card = element('div', '', 'question-content');
      card.append(text);
      if (!editing && member.host != null && (row.host == null || mine)) {
        swipeQuestion(card, text, row, mine, hosts[member.host].color);
      }
      lane.append(card);
    } else item.append(text);
    if (expanded === row.id) {
      const actions = element('div', '', 'actions');
      if (canEdit || (member.host != null && row.type === 'question')) {
        actions.append(iconButton('edit', 'Изменить текст', () => edit(row.type, row)));
      }
      if (canEdit && row.type === 'question') {
        actions.append(iconButton('trash', 'Удалить вопрос', () => confirmDeletion('Удалить вопрос?', row.text,
          () => action({ action: 'delete-question', id: row.id, rev: row.rev })), 'delete-icon'));
      }
      if (actions.childElementCount) lane.append(actions);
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
    let state = key ? await api('scripts/' + id + '/join', { key }) : await api('scripts/' + id);
    if (generation !== routeVersion) return;
    if (key) history.replaceState(null, '', '#' + id);
    if (entryRoleSettings && (state.member.canManage || state.member.mayReturn)) {
      const role = await chooseEntryRole(state);
      if (role === undefined || generation !== routeVersion) return;
      state = await api('scripts/' + id + '/actions', { action: 'enter-role', role });
      if (generation !== routeVersion) return;
    }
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
  entryRoleSettings = settings.entryRoleSettings === true;
  scriptImport = settings.scriptImport === true;
  hostColorSettings = settings.hostColorSettings === true;
  addEventListener('hashchange', route);
  route();
}).catch(() => {
  app.append(element('p', 'Не удалось подключиться к серверу.', 'muted'),
    button('Повторить', () => location.reload()));
});
