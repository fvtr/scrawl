// The "scene" tab: scenes, add tiles, layer list, selected layer properties.
import { el, svg, ICONS, group, rangeRow, segRow, selectRow, switchRow, colorRow, button, iconButton, labelBlock } from './ui.js';
import { BLENDS, FONTS, LAYER_TYPES } from './layers.js';

const ADD = [
  ['image', 'picture'],
  ['video', 'video'],
  ['text', 'text'],
  ['screen', 'screen'],
  ['webcam', 'camera 2'],
  ['shape', 'color'],
];

const pct = (v) => `${Math.round(v * 100)}%`;

export function scenePanel(ctx) {
  const { selected } = ctx;
  const nodes = [scenesGroup(ctx), addGroup(ctx), layersGroup(ctx)];
  if (selected) nodes.push(...propsGroups(selected, ctx));
  else nodes.push(el('div', { class: 'group' }, el('div', { class: 'row-note' }, 'click something in the preview or the list to edit it.')));
  return nodes;
}

function scenesGroup(ctx) {
  const { scenes, scene, act } = ctx;
  const chips = el('div', { class: 'chips', role: 'tablist', 'aria-label': 'scenes' });
  scenes.forEach((sc, i) => {
    const b = el('button', { class: 'chip', type: 'button', role: 'tab', 'aria-selected': String(sc.id === scene.id), title: i < 9 ? `ctrl+alt+${i + 1}` : '' }, sc.name);
    b.addEventListener('click', () => act.switchScene(sc.id));
    chips.append(b);
  });
  const add = el('button', { class: 'chip chip-add', type: 'button', title: 'new scene', 'aria-label': 'new scene' }, svg(ICONS.plus));
  add.addEventListener('click', () => act.addScene());
  chips.append(add);

  const name = el('input', { class: 'text-input', type: 'text', value: scene.name, 'aria-label': 'scene name', maxlength: 24 });
  name.addEventListener('change', () => act.renameScene(name.value.trim() || scene.name));
  const tools = el(
    'div',
    { class: 'row-inline scene-tools' },
    name,
    button('copy', 'btn btn-quiet', () => act.duplicateScene()),
    scenes.length > 1 ? button('delete', 'btn btn-danger', () => act.deleteScene()) : '',
  );
  return group('scenes', [chips, tools]);
}

function addGroup(ctx) {
  const grid = el('div', { class: 'tiles' });
  // these two exist already, unless somebody deleted them
  const gone = [['camera', 'camera'], ['ink', 'ink']].filter(([type]) => !ctx.scene.layers.some((l) => l.type === type));
  for (const [type, label] of [...gone, ...ADD]) {
    const b = el('button', { class: 'tile', type: 'button' }, svg(ICONS[type]), el('span', {}, label));
    b.addEventListener('click', () => ctx.act.add(type));
    grid.append(b);
  }
  return group('add', [grid, el('div', { class: 'row-note add-note' }, 'or drop pictures and videos on the preview, or paste one with ctrl+v')]);
}

function layersGroup(ctx) {
  const { scene, selected, act } = ctx;
  const list = el('ol', { class: 'layers', 'aria-label': 'layers, front first' });
  const layers = [...scene.layers].reverse(); // front first
  layers.forEach((layer) => {
    const row = el('li', { class: `layer${selected && selected.id === layer.id ? ' selected' : ''}${layer.visible ? '' : ' hidden-layer'}`, draggable: 'true', 'data-id': layer.id });
    const name = el('span', { class: 'layer-name' }, layer.name);
    row.append(
      el('span', { class: 'layer-icon' }, svg(ICONS[layer.type] || ICONS.image)),
      name,
      iconButton(layer.locked ? 'lock' : 'unlock', layer.locked ? 'unlock' : 'lock', () => act.update(layer, { locked: !layer.locked }, true), `mini-btn${layer.locked ? ' on' : ''}`),
      iconButton(layer.visible ? 'eye' : 'eyeOff', layer.visible ? 'hide' : 'show', () => act.update(layer, { visible: !layer.visible }, true), 'mini-btn'),
    );
    row.addEventListener('click', () => act.select(layer));
    row.tabIndex = 0;
    row.addEventListener('keydown', (e) => {
      if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        act.select(layer);
      }
    });
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/x-layer', layer.id);
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes('text/x-layer')) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      row.classList.toggle('drop-before', !after);
      row.classList.toggle('drop-after', after);
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
    row.addEventListener('drop', (e) => {
      const id = e.dataTransfer.getData('text/x-layer');
      row.classList.remove('drop-before', 'drop-after');
      if (!id || id === layer.id) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      // list is front-first; scene.layers is back-first
      const targetIndex = scene.layers.findIndex((l) => l.id === layer.id);
      act.moveLayer(id, after ? targetIndex : targetIndex + 1);
    });
    list.append(row);
  });
  return group('layers', [list], el('span', { class: 'group-hint' }, 'front on top'));
}

function propsGroups(layer, ctx) {
  const { act, media } = ctx;
  const up = (patch, rerender = false) => act.update(layer, patch, rerender);
  const groups = [];

  const name = el('input', { class: 'text-input', type: 'text', value: layer.name, 'aria-label': 'layer name', maxlength: 32 });
  name.addEventListener('change', () => up({ name: name.value.trim() || LAYER_TYPES[layer.type]?.label || layer.type }, true));
  const head = el('div', { class: 'row-inline props-head' }, name);
  if (layer.type !== 'ink') head.append(button('copy', 'btn btn-quiet', () => act.duplicate(layer)));
  head.append(button('delete', 'btn btn-danger', () => act.remove(layer)));

  // ---- type specific first: it's what you came for
  const typeRows = [head];
  if (layer.type === 'camera') {
    typeRows.push(
      segRow('background', [['none', 'keep'], ['blur', 'blur'], ['remove', 'remove']], layer.bg || 'none', (v) => up({ bg: v }, true)),
    );
    if (layer.bg === 'blur') typeRows.push(rangeRow('blur strength', layer.bgBlur, { min: 2, max: 40, step: 1, fmt: (v) => `${v}px` }, (v) => up({ bgBlur: v })));
    if (layer.bg === 'blur' || layer.bg === 'remove') typeRows.push(rangeRow('edge softness', layer.bgFeather, { min: 0, max: 12, step: 0.5, fmt: (v) => `${v}px` }, (v) => up({ bgFeather: v })));
    if (layer.bg === 'remove') typeRows.push(el('div', { class: 'row-note' }, 'the layers under the camera show through. add a picture or video below it for a virtual background.'));
    typeRows.push(
      el('div', { class: 'row-inline btn-row' }, button('virtual background...', 'btn', () => act.virtualBackground())),
      rangeRow('darken', layer.dim || 0, { min: 0, max: 0.9, step: 0.05, fmt: pct }, (v) => up({ dim: v })),
      el('div', { class: 'row-note' }, 'picture adjustments for the webcam live in the camera tab.'),
    );
    if (layer.locked) {
      typeRows.push(el('div', { class: 'row' }, labelBlock('locked', 'unlock to move or resize it, e.g. for a small picture-in-picture'), button('unlock', 'btn', () => up({ locked: false }, true))));
    }
    if (ctx.segError) typeRows.push(el('div', { class: 'row-note warn' }, `background removal failed to load: ${ctx.segError}`));
  } else if (layer.type === 'text') {
    const ta = el('textarea', { class: 'text-area', rows: 2, 'aria-label': 'text', spellcheck: 'false' }, layer.text);
    ta.addEventListener('input', () => up({ text: ta.value }));
    ta.id = 'layer-text';
    typeRows.push(
      ta,
      el('div', { class: 'row-note' }, '{time} and {date} update live'),
      selectRow('font', Object.entries(FONTS).map(([v, f]) => [v, f.label]), layer.font, (v) => up({ font: v })),
      segRow('weight', [[400, 'regular'], [700, 'bold'], [900, 'heavy']], layer.weight, (v) => up({ weight: v })),
      rangeRow('size', layer.size, { min: 12, max: 240, step: 1, fmt: (v) => `${v}px` }, (v) => up({ size: v })),
      colorRow('colour', layer.color, (v) => up({ color: v })),
      segRow('align', [['left', 'left'], ['center', 'centre'], ['right', 'right']], layer.align, (v) => up({ align: v })),
      rangeRow('outline', layer.outline, { min: 0, max: 12, step: 0.5, fmt: (v) => `${v}px` }, (v) => up({ outline: v })),
      colorRow('outline colour', layer.outlineColor, (v) => up({ outlineColor: v })),
      switchRow('background box', !!layer.bg, (v) => up({ bg: v ? '#111111' : '' }, true)),
    );
    if (layer.bg) {
      typeRows.push(
        colorRow('box colour', layer.bg, (v) => up({ bg: v })),
        rangeRow('box opacity', layer.bgOpacity, { min: 0.1, max: 1, step: 0.05, fmt: pct }, (v) => up({ bgOpacity: v })),
      );
    }
    typeRows.push(switchRow('shadow', layer.shadow, (v) => up({ shadow: v })));
  } else if (layer.type === 'video') {
    typeRows.push(
      el('div', { class: 'row-inline btn-row' }, button(layer.paused ? 'play' : 'pause', 'btn', () => up({ paused: !layer.paused }, true)), button('restart', 'btn btn-quiet', () => act.restartVideo(layer))),
      switchRow('loop', layer.loop !== false, (v) => up({ loop: v })),
      switchRow('sound', layer.muted === false, (v) => up({ muted: !v }), 'plays on this pc only, discord gets your mic'),
      segRow('speed', [[0.5, '0.5x'], [1, '1x'], [1.5, '1.5x'], [2, '2x']], layer.rate || 1, (v) => up({ rate: v })),
    );
  } else if (layer.type === 'image') {
    const info = media.info(layer.media);
    if (info?.kind === 'anim') {
      typeRows.push(
        el('div', { class: 'row-note' }, `animated, ${info.frames} frames`),
        segRow('speed', [[0.5, '0.5x'], [1, '1x'], [2, '2x']], layer.rate || 1, (v) => up({ rate: v })),
      );
    }
  } else if (layer.type === 'screen') {
    typeRows.push(
      el('div', { class: 'row' }, labelBlock('source', layer.sourceName || 'none picked'), button('change...', 'btn', () => act.pickScreen(layer))),
    );
  } else if (layer.type === 'webcam') {
    const cams = ctx.cameras.length ? ctx.cameras.map((c) => [c.id, c.label]) : [['', 'no cameras found']];
    typeRows.push(selectRow('device', cams, layer.deviceId, (v) => act.setWebcam(layer, v)));
  } else if (layer.type === 'shape') {
    typeRows.push(colorRow('colour', layer.color, (v) => up({ color: v })));
  } else if (layer.type === 'ink') {
    typeRows.push(
      el('div', { class: 'row-note' }, 'your drawing. move it in the list to put stickers above or below the ink.'),
      el('div', { class: 'row-inline btn-row' }, button('clear ink', 'btn', () => act.clearInk())),
    );
  }
  groups.push(group(layer.type === 'ink' ? 'ink' : LAYER_TYPES[layer.type]?.label || layer.type, typeRows));

  // ---- layout
  if (layer.type !== 'ink') {
    groups.push(
      group('layout', [
        el(
          'div',
          { class: 'row-inline btn-row' },
          button('fill frame', 'btn', () => act.fill(layer)),
          button('fit', 'btn btn-quiet', () => act.fit(layer)),
          button('centre', 'btn btn-quiet', () => up({ x: 0.5, y: 0.5 }, true)),
          layer.rot ? button('straighten', 'btn btn-quiet', () => up({ rot: 0 }, true)) : '',
        ),
        layer.type === 'text'
          ? ''
          : rangeRow('size', layer.w, { min: 0.05, max: 2, step: 0.01, fmt: pct }, (v) => {
              const k = v / layer.w;
              up({ w: v, h: layer.h * k });
            }),
        rangeRow('left / right', layer.x, { min: -0.2, max: 1.2, step: 0.005, fmt: pct }, (v) => up({ x: v })),
        rangeRow('up / down', layer.y, { min: -0.2, max: 1.2, step: 0.005, fmt: pct }, (v) => up({ y: v })),
        rangeRow('rotation', layer.rot, { min: -180, max: 180, step: 1, fmt: (v) => `${v}°` }, (v) => up({ rot: v })),
        layer.type !== 'text' ? rangeRow('rounded corners', layer.radius, { min: 0, max: 200, step: 1, fmt: (v) => `${v}px` }, (v) => up({ radius: v })) : '',
        ['image', 'video', 'screen', 'webcam', 'text'].includes(layer.type) ? switchRow('flip', layer.flip, (v) => up({ flip: v })) : '',
        el('div', { class: 'row-note' }, `drag in the preview to move. corners resize, the dot rotates${LAYER_TYPES[layer.type]?.free ? ', shift + corner stretches' : ''}.`),
      ]),
    );
  }

  // ---- look
  const look = [
    rangeRow('opacity', layer.opacity, { min: 0, max: 1, step: 0.01, fmt: pct }, (v) => up({ opacity: v })),
    selectRow('blend', Object.entries(BLENDS), layer.blend || 'source-over', (v) => up({ blend: v })),
  ];
  if (['image', 'video', 'screen', 'webcam', 'text'].includes(layer.type)) {
    look.push(
      rangeRow('brightness', layer.brightness, { min: 0, max: 200, step: 1, fmt: (v) => `${v}%` }, (v) => up({ brightness: v })),
      rangeRow('contrast', layer.contrast, { min: 0, max: 200, step: 1, fmt: (v) => `${v}%` }, (v) => up({ contrast: v })),
      rangeRow('saturation', layer.saturation, { min: 0, max: 200, step: 1, fmt: (v) => `${v}%` }, (v) => up({ saturation: v })),
      rangeRow('hue', layer.hue, { min: -180, max: 180, step: 1, fmt: (v) => `${v}°` }, (v) => up({ hue: v })),
      rangeRow('blur', layer.blur, { min: 0, max: 30, step: 0.5, fmt: (v) => `${v}px` }, (v) => up({ blur: v })),
    );
  }
  groups.push(group('look', look));
  return groups;
}
