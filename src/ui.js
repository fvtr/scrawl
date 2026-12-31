// Small DOM helpers + the row controls used by every panel. Controls take a
// value and a callback so they work for settings and for layer properties.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== '' && c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

export function svg(path, cls = 'ico') {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 20 20');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = path;
  return s;
}

export const ICONS = {
  image: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3.5 13.5l4-4 3 3 2-2 4 4"/><circle cx="13" cy="7.5" r="1.3"/>',
  video: '<rect x="3" y="4.5" width="14" height="11" rx="2"/><path d="M8.5 7.5v5l4-2.5z"/>',
  text: '<path d="M4.5 5.5h11M10 5.5v10M7.5 15.5h5"/>',
  screen: '<rect x="2.5" y="3.5" width="15" height="10" rx="1.5"/><path d="M7 16.5h6M10 13.5v3"/>',
  webcam: '<circle cx="10" cy="8.5" r="5"/><circle cx="10" cy="8.5" r="1.8"/><path d="M6.5 17h7"/>',
  camera: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h7A1.5 1.5 0 0 1 13 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5z"/><path d="M13 8.5l4-2.2v7.4l-4-2.2"/>',
  shape: '<rect x="4" y="4" width="12" height="12" rx="2.5"/>',
  ink: '<path d="M4 15.5c2.5-1 3.5-4.5 6-6.5s4.5-1.5 6-4"/><circle cx="4" cy="15.5" r="1"/>',
  eye: '<path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z"/><circle cx="10" cy="10" r="2.2"/>',
  eyeOff: '<path d="M3 3l14 14M8.3 5.3A8 8 0 0 1 10 5c4.7 0 7.5 5 7.5 5a13 13 0 0 1-2.2 2.8M5.4 6.6A13 13 0 0 0 2.5 10s2.8 5 7.5 5c1 0 1.9-.2 2.7-.5"/>',
  lock: '<rect x="5" y="9" width="10" height="7.5" rx="1.5"/><path d="M7 9V7a3 3 0 0 1 6 0v2"/>',
  unlock: '<rect x="5" y="9" width="10" height="7.5" rx="1.5"/><path d="M7 9V7a3 3 0 0 1 5.8-1"/>',
  plus: '<path d="M10 4.5v11M4.5 10h11"/>',
  grip: '<circle cx="7.5" cy="6" r="1"/><circle cx="12.5" cy="6" r="1"/><circle cx="7.5" cy="10" r="1"/><circle cx="12.5" cy="10" r="1"/><circle cx="7.5" cy="14" r="1"/><circle cx="12.5" cy="14" r="1"/>',
};

export function group(title, rows, extra) {
  return el('section', { class: 'group' }, el('div', { class: 'group-title' }, title, extra || ''), ...rows);
}

export function labelBlock(label, note) {
  return el('div', { class: 'row-label' }, el('span', {}, label), note ? el('span', { class: 'row-note' }, note) : '');
}

export function switchRow(label, checked, onChange, note) {
  const input = el('input', { type: 'checkbox', role: 'switch', 'aria-label': label });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'row' }, labelBlock(label, note), el('span', { class: 'switch' }, input, el('span')));
}

export function rangeFill(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  input.style.setProperty('--p', `${((Number(input.value) - min) / (max - min)) * 100}%`);
}

export function rangeRow(label, value, { min, max, step, fmt = (v) => String(v), note }, onInput, onCommit) {
  const input = el('input', { type: 'range', min, max, step, 'aria-label': label });
  input.value = value;
  const val = el('span', { class: 'row-value' }, fmt(Number(value)));
  rangeFill(input);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    val.textContent = fmt(v);
    rangeFill(input);
    onInput(v);
  });
  if (onCommit) input.addEventListener('change', () => onCommit(Number(input.value)));
  return el('div', { class: 'row stack' }, el('div', { class: 'row-head' }, labelBlock(label, note), val), input);
}

let segCount = 0;
export function segRow(label, options, value, onChange) {
  const seg = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const name = `seg-${segCount++}`;
  for (const [v, text] of options) {
    const input = el('input', { type: 'radio', name, value: String(v) });
    input.checked = value === v;
    input.addEventListener('change', () => onChange(v));
    seg.append(el('label', {}, input, el('span', {}, text)));
  }
  return label ? el('div', { class: 'row stack' }, el('span', {}, label), seg) : seg;
}

export function selectEl(options, value, onChange, { wide, label } = {}) {
  const sel = el('select', { class: `select${wide ? ' wide' : ''}`, 'aria-label': label || '' });
  for (const [v, text] of options) {
    const o = el('option', { value: String(v) }, text);
    if (value === v) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener('change', () => {
    const opt = options.find(([v]) => String(v) === sel.value);
    onChange(opt ? opt[0] : sel.value);
  });
  return sel;
}

export function selectRow(label, options, value, onChange, note) {
  return el('div', { class: 'row' }, labelBlock(label, note), selectEl(options, value, onChange, { label }));
}

export function colorRow(label, value, onInput, extra) {
  const input = el('input', { type: 'color', class: 'color', 'aria-label': label });
  input.value = value || '#ffffff';
  input.addEventListener('input', () => onInput(input.value));
  return el('div', { class: 'row' }, labelBlock(label), el('div', { class: 'row-inline' }, extra || '', input));
}

export function button(text, cls, onClick, attrs = {}) {
  const b = el('button', { class: cls, type: 'button', ...attrs }, text);
  b.addEventListener('click', onClick);
  return b;
}

export function iconButton(icon, label, onClick, cls = 'mini-btn') {
  const b = el('button', { class: cls, type: 'button', title: label, 'aria-label': label }, svg(ICONS[icon]));
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}
