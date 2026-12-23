import { h, markup } from './dom';
import { Calibration, type Control } from '../game/calibration';
import { calibrated, channels, isWheel, wheelProfile, readWheel, saveWheel, valid, type Travel } from '../game/wheel';

const rim = `<g class="moving">
  <circle cx="60" cy="60" r="48" fill="none" stroke="currentColor" stroke-width="10"/>
  <path d="M13 53 47 50Q60 47 73 50L107 53V64L79 66Q72 67 70 76L66 107H54L50 76Q48 67 41 66L13 64Z" fill="currentColor"/>
  <circle cx="60" cy="60" r="14" fill="#191d1c" stroke="currentColor" stroke-width="3"/>
  <circle cx="60" cy="60" r="5" fill="currentColor"/>
  <path d="M60 6V18" stroke="var(--sign)" stroke-width="6"/>
</g>`;
function pedal(brake: boolean) {
  const w = brake ? 64 : 40, y = brake ? 35 : 17;
  return `<path d="M60 9V68" stroke="currentColor" stroke-width="9" opacity=".45"/>
    <g class="moving">
      <rect x="${60 - w / 2}" y="${y}" width="${w}" height="${105 - y}" rx="8" stroke="currentColor" stroke-width="4" fill="#191d1c"/>
      <path d="${Array.from({ length: brake ? 5 : 7 }, (_, i) => 'M' + (70 - w / 2) + ' ' + (y + 13 + i * 11) + 'h' + (w - 20)).join('')}" stroke="currentColor" stroke-linecap="round" stroke-width="4"/>
    </g>`;
}
function tile(key: Control, label: string) {
  const svg = markup<SVGSVGElement>(`<svg aria-hidden="true" viewBox="0 0 120 120">${key === 'steer' ? rim : pedal(key === 'brake')}</svg>`);
  const moving = svg.querySelector<SVGGElement>('.moving')!, value = h('b');
  const el = h('button', 'wheel-tile', h('span', '', label), svg, value);
  el.dataset.control = key; el.setAttribute('aria-label', 'Recalibrate ' + label);
  let last = NaN;
  return { el, paint(x: number, active: boolean, ready: boolean) {
    el.classList.toggle('learning', active); el.classList.toggle('mapped', ready);
    const pct = Math.round(100 * x);
    if (last === pct) return;
    last = pct;
    moving.style.transform = key === 'steer' ? 'rotate(' + pct * 1.35 + 'deg)' :
      'translateY(' + pct * .09 + '%) scaleY(' + (1 - .0035 * pct) + ')';
    el.style.setProperty('--travel', Math.abs(pct) + '%');
    value.textContent = (key === 'steer' && pct ? (pct < 0 ? '← ' : '→ ') : '') + Math.abs(pct) + '%';
  } };
}

const bindings = ['down', 'up', 'hand'] as const;
type Binding = typeof bindings[number];
export function wheelPage(close: () => void) {
  const device = h('select'), prompt = h('h2'), note = h('p', 'wheel-note');
  device.setAttribute('aria-label', 'Wheel'); prompt.setAttribute('role', 'status');
  const back = h('button', '', 'Back'), done = h('button', 'wheel-next'), reset = h('button', '', 'Start over'), forget = h('button', '', 'Forget wheel');
  const tiles = { steer: tile('steer', 'Steering'), brake: tile('brake', 'Brake'), gas: tile('gas', 'Throttle') };
  const keys = bindings.map((k, i) => {
    const status = h('b'), el = h('button', '', ['Shift −', 'Shift +', 'Handbrake'][i], status);
    el.onclick = () => { listening = listening === k ? null : k; released = !selected()?.buttons.some(b => b.pressed); warning = ''; };
    return { el, status, k };
  });
  const options = h('details', '', h('summary', '', 'Paddles & handbrake'), h('div', 'wheel-keys', ...keys.map(b => b.el)));
  const el = h('section', 'page plate wheel-setup', h('div', 'body',
    h('header', '', h('h1', '', 'Steering wheel'), back), device, prompt,
    h('div', 'wheel-tiles', tiles.steer.el, tiles.brake.el, tiles.gas.el), note, options,
    h('footer', 'wheel-actions', done, reset, forget)));
  const pads = () => Array.from(navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g?.connected);
  const selected = () => pads().find(g => g.index === Number(device.value));
  let setup: Calibration | null = null, signature = '', warning = '', dirty = false;
  let listening: Binding | null = null, released = false;
  function start(g = selected(), fresh = false) {
    setup = g && !fresh && calibrated(g) ? new Calibration(g, wheelProfile()!) : null;
    dirty = false; options.open = false; listening = null; warning = '';
  }
  function begin(control?: Control) {
    const g = selected();
    if (!g || control && !setup?.result) return;
    setup = new Calibration(g, control ? setup!.result! : undefined, control);
    dirty = true; listening = null; warning = ''; options.open = false;
  }
  for (const k of Object.keys(tiles) as Control[]) tiles[k].el.onclick = () => begin(k);
  device.onchange = () => start(); back.onclick = close; reset.onclick = () => start(selected(), true);
  forget.onclick = () => { const ok = saveWheel(null); start(); if (!ok) warning = 'Storage unavailable. Cleared for this visit only.'; };
  done.onclick = () => {
    if (!setup) return begin();
    if (!setup.result) return;
    if (dirty && !saveWheel(setup.result)) { start(); warning = 'Storage unavailable. Active for this visit only.'; return; }
    close();
  };
  function update() {
    const all = pads(), list = JSON.stringify(all.map(g => [g.index, g.id, g.axes.length, g.buttons.length]));
    if (list !== signature) {
      signature = list;
      const preferred = all.find(calibrated) ?? all.find(isWheel) ?? all[0];
      device.replaceChildren(...all.map(g => new Option(g.id, String(g.index))));
      if (preferred) device.value = String(preferred.index);
      else device.append(new Option('No wheel detected', ''));
      device.disabled = all.length < 2;
      start(preferred);
    }
    const g = all.find(g => g.index === Number(device.value));
    if (g) setup?.sample(g);
    const p = setup?.draft, ready = setup?.result, active = setup?.active;
    const r = g && ready ? readWheel(ready, g) : null;
    const neutral = !r || (!r.gas && !r.brake && !r.hand && !r.up && !r.down && Math.abs(r.steer) <= .12);
    if (!options.open && listening) { listening = null; warning = ''; }
    if (g && ready && listening) {
      const presses = g.buttons.flatMap((b, i) => b.pressed ? [i] : []);
      if (!presses.length) released = true;
      if (released && presses.length === 1) {
        const i = presses[0], candidate = { ...ready, [listening]: ready[listening] === i ? undefined : i };
        if (valid(candidate)) { Object.assign(ready, candidate); dirty = true; listening = null; warning = ''; }
        else warning = 'Already assigned. Try a different button.';
        released = false;
      }
    }
    const now = g ? channels(g) : [];
    // While learning, use the available hardware range. The peak so far would always read 100%.
    const amount = (t?: Travel) => {
      if (!t) return 0;
      const limit = t.end > t.rest ? 1 : t.channel < g!.axes.length ? -1 : 0;
      return Math.max(0, Math.min(1, (now[t.channel] - t.rest) / (limit - t.rest)));
    };
    tiles.steer.paint(r?.steer ?? amount(p?.right) - amount(p?.left), active === 'steer', !!p?.right && active !== 'steer');
    tiles.gas.paint(r?.gas ?? amount(p?.gas), active === 'gas', !!p?.gas && active !== 'gas');
    tiles.brake.paint(r?.brake ?? amount(p?.brake), active === 'brake', !!p?.brake && active !== 'brake');
    for (const t of Object.values(tiles)) t.el.disabled = !ready || !neutral || !!listening;
    for (const { el, status, k } of keys) {
      const i = p?.[k], name = listening === k ? 'Press…' : i === undefined ? '+' : String(i + 1);
      if (status.textContent !== name) status.textContent = name;
      el.classList.toggle('lit', listening === k || !!r?.[k]);
    }
    options.hidden = !ready; forget.hidden = !wheelProfile(); reset.hidden = !setup;
    const title = !g ? 'Connect your wheel and press a button.' : !setup ? 'Center the wheel and release the pedals.' :
      active === 'steer' ? !p?.right ? 'Turn fully left, then fully right.' : 'Finish the turn and return to center.' :
      active === 'gas' ? 'Press the throttle fully and release.' : active === 'brake' ? 'Press the brake fully and release.' :
      listening ? 'Press a wheel button to assign it.' : 'Test your controls.';
    const help = warning || setup?.error || (!g ? 'Your browser needs to recognize the wheel as a gamepad.' :
      !setup ? 'Press and release each pedal once before starting.' : active ? 'Move the highlighted control. We’ll learn its range automatically.' :
      listening ? 'Press its current button to unassign it.' : !neutral ? 'Center the wheel and release the controls to finish.' :
      options.open ? 'Select a binding. Use Manual in Settings for paddle shifts.' : 'Click an icon to recalibrate just that control.');
    if (prompt.textContent !== title) prompt.textContent = title;
    if (note.textContent !== help) note.textContent = help;
    const label = dirty ? 'Save' : setup ? 'Done' : 'Start';
    if (done.textContent !== label) done.textContent = label;
    const wasDisabled = done.disabled;
    done.disabled = !g || !!setup && (!ready || !neutral || !!listening);
    if (wasDisabled && !done.disabled && document.activeElement === document.body) done.focus({ preventScroll: true });
  }
  return { name: 'wheel', el, open() { update(); done.focus(); }, update, nav() { return true; } };
}
