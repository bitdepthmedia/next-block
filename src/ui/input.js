import { CONFIG } from '../game/index.js';

export function bindControls({
  board,
  tray,
  run,
  phase,
  modal,
  command,
  start,
  pause,
  inspect,
  inspectCell,
  closeInspector,
  card,
  clearNotice,
}) {
  const moveKeys = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowDown: 'soft',
    ArrowUp: 'rotateCW',
    KeyX: 'rotateCW',
    KeyZ: 'rotateCCW',
    Space: 'hard',
  };
  const repeated = new Map();
  let swapTimer = 0,
    swapPending = false;
  function release() {
    for (const id of repeated.values()) clearTimeout(id);
    repeated.clear();
    clearTimeout(swapTimer);
    swapPending = false;
  }
  function repeat(code, name, ms) {
    repeated.set(
      code,
      setTimeout(() => {
        if (phase() !== 'playing' || modal()) return repeated.delete(code);
        command(name);
        repeat(code, name, CONFIG.repeatInterval);
      }, ms),
    );
  }
  window.addEventListener('keydown', (e) => {
    if (
      modal() ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)
    )
      return;
    const code = e.code;
    if (code === 'Escape' && closeInspector()) {
      e.preventDefault();
      return;
    }
    if ((code === 'KeyP' || code === 'Escape') && run()) {
      e.preventDefault();
      if (!e.repeat) pause();
      return;
    }
    if (code === 'KeyI') {
      e.preventDefault();
      if (!e.repeat) inspect();
      return;
    }
    if (code === 'Enter' && !e.repeat && (e.target.tagName === 'BODY' || e.target === board)) {
      e.preventDefault();
      if (phase() === 'ready' || phase() === 'over') start();
      else if (phase() === 'paused') pause();
      return;
    }
    if (phase() !== 'playing') return;
    if (e.target.closest?.('button,a,summary') && ['Space', 'Enter'].includes(code)) return;
    if (code === 'KeyC') {
      e.preventDefault();
      if (e.repeat || swapPending) return;
      swapPending = true;
      swapTimer = setTimeout(() => {
        swapPending = false;
        command('swap', run().selected);
      }, 330);
      return;
    }
    if (/^(Digit|Numpad)[123]$/.test(code)) {
      e.preventDefault();
      if (e.repeat) return;
      const slot = Number(code.at(-1)) - 1;
      if (swapPending) {
        clearTimeout(swapTimer);
        swapPending = false;
        command('swap', slot);
      } else command('select', slot);
      return;
    }
    const action = moveKeys[code];
    if (!action) return;
    e.preventDefault();
    if (e.repeat || repeated.has(code)) return;
    command(action);
    if (['left', 'right', 'soft'].includes(action)) repeat(code, action, CONFIG.repeatDelay);
  });
  window.addEventListener('keyup', (e) => {
    clearTimeout(repeated.get(e.code));
    repeated.delete(e.code);
  });
  window.addEventListener('blur', release);
  const pointers = new Map();
  let gesture = null,
    boardHold;
  board.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || modal()) return;
    e.preventDefault();
    board.focus({ preventScroll: true });
    board.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!gesture)
      gesture = {
        x: e.clientX,
        y: e.clientY,
        anchorX: e.clientX,
        anchorY: e.clientY,
        time: e.timeStamp,
        moved: false,
        two: false,
        ready: phase() === 'ready',
      };
    if (pointers.size > 1) {
      gesture.two = true;
      clearTimeout(boardHold);
    } else if (phase() === 'playing')
      boardHold = setTimeout(() => {
        if (!gesture || gesture.moved || gesture.two) return;
        const r = board.getBoundingClientRect();
        gesture.inspected = inspectCell(
          Math.floor(((gesture.x - r.left) * 12) / r.width),
          2 + Math.floor(((gesture.y - r.top) * 18) / r.height),
        );
      }, 480);
  });
  board.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || !gesture || phase() !== 'playing' || gesture.two) return;
    const g = gesture,
      unit = board.clientWidth / 12,
      dx = e.clientX - g.anchorX,
      dy = e.clientY - g.anchorY;
    if (Math.abs(e.clientX - g.x) + Math.abs(e.clientY - g.y) > 9) {
      g.moved = true;
      clearTimeout(boardHold);
    }
    if (Math.abs(dx) >= unit * 0.63 && Math.abs(dx) > Math.abs(dy) * 0.65) {
      const steps = Math.max(1, Math.floor(Math.abs(dx) / unit));
      for (let i = 0; i < steps; i++) command(dx > 0 ? 'right' : 'left');
      g.anchorX = e.clientX;
    }
    const velocity = (e.clientY - g.y) / Math.max(1, e.timeStamp - g.time);
    if (dy >= unit * 0.78 && velocity < 0.65) {
      for (let i = 0; i < Math.max(1, Math.floor(dy / unit)); i++) command('soft');
      g.anchorY = e.clientY;
    }
  });
  board.addEventListener('pointerup', (e) => {
    if (!pointers.delete(e.pointerId) || !gesture || pointers.size) return;
    const g = gesture;
    gesture = null;
    clearTimeout(boardHold);
    if (g.inspected) return;
    if (g.ready) {
      start();
      return;
    }
    if (phase() !== 'playing') return;
    const dy = e.clientY - g.y,
      dx = e.clientX - g.x,
      ms = Math.max(1, e.timeStamp - g.time);
    if (g.two && ms < 500) {
      command('rotateCCW');
      return;
    }
    if (dy > Math.max(30, board.clientWidth * 0.1) && dy > 1.3 * Math.abs(dx) && dy / ms >= 0.55)
      command('hard');
    else if (!g.moved && Math.abs(dx) + Math.abs(dy) < 13 && ms < 450) command('rotateCW');
  });
  board.addEventListener('pointercancel', () => {
    clearTimeout(boardHold);
    pointers.clear();
    gesture = null;
  });
  let held,
    heldSlot = -1,
    suppress = false,
    anchor;
  const cancelHold = () => clearTimeout(held);
  tray.addEventListener('pointerdown', (e) => {
    const target = e.target.closest('[data-slot]');
    if (!target || e.button !== 0) return;
    clearTimeout(held);
    heldSlot = Number(target.dataset.slot);
    suppress = false;
    anchor = [e.clientX, e.clientY];
    if (phase() === 'playing')
      held = setTimeout(() => {
        suppress = true;
        command('swap', heldSlot);
        board.focus({ preventScroll: true });
      }, 450);
  });
  tray.addEventListener('pointermove', (e) => {
    if (anchor && Math.hypot(e.clientX - anchor[0], e.clientY - anchor[1]) > 12) cancelHold();
  });
  for (const n of ['pointercancel', 'pointerup', 'pointerleave'])
    tray.addEventListener(n, () => {
      cancelHold();
      anchor = null;
    });
  tray.addEventListener('contextmenu', (e) => e.preventDefault());
  tray.addEventListener('click', (e) => {
    const el = e.target.closest('[data-slot]');
    if (!el) return;
    if (suppress && e.detail !== 0) {
      suppress = false;
      return;
    }
    const i = Number(el.dataset.slot);
    command('select', i);
    card(i);
    if (phase() === 'playing') board.focus({ preventScroll: true });
  });
  document.addEventListener('visibilitychange', () => {
    release();
    if (document.hidden) {
      clearNotice();
      if (phase() === 'playing') pause();
    }
  });
  return release;
}
