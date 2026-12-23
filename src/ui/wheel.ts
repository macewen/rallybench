import * as usb from '../game/g29';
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
function icon(key: Control) {
  const svg = markup<SVGSVGElement>(`<svg aria-hidden="true" viewBox="0 0 120 120">${key === 'steer' ? rim : pedal(key === 'brake')}</svg>`);
  const moving = svg.querySelector<SVGGElement>('.moving')!;
  let previous: number | undefined;
  return { svg, rotate(pct: number) {
    if (pct === previous) return;
    previous = pct;
    moving.style.transform = key === 'steer' ? 'rotate(' + pct * 1.35 + 'deg)' :
      'translateY(' + pct * .09 + '%) scaleY(' + (1 - .0035 * pct) + ')';
  } };
}
function tile(key: Control, label: string) {
  const { svg, rotate } = icon(key), value = h('b');
  const el = h('button', 'wheel-mini', svg, value);
  el.dataset.control = key; el.setAttribute('aria-label', 'Recalibrate ' + label);
  let last = NaN;
  return { el, paint(x: number, active: boolean, ready: boolean) {
    el.classList.toggle('learning', active); el.classList.toggle('mapped', ready);
    const pct = Math.round(100 * x);
    if (last === pct) return;
    last = pct;
    el.classList.toggle('engaged', pct !== 0);
    el.style.setProperty('--pressure', Math.abs(pct) + '%');
    rotate(pct);
    value.textContent = (key === 'steer' && pct ? (pct < 0 ? '← ' : '→ ') : '') + Math.abs(pct) + '%';
  } };
}


const bindings = ['up', 'down'] as const;
type Binding = typeof bindings[number];
export function wheelColumn(gearbox: () => 'auto' | 'manual', toggleGearbox: () => void) {
  const mode = h('button', 'wheel-mode');
  mode.onclick = toggleGearbox;
  mode.title = 'Switch between automatic shifting and manual paddle shifts';
  const action = h('button', 'wheel-link', markup<SVGSVGElement>(`<svg viewBox="-4 0 52 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
    <path class="cords" d="M-3 10h8m34 0h8"/>
    <g class="plug"><path d="M14 4H9a4 4 0 0 0-4 4v4a4 4 0 0 0 4 4h5Z"/><path d="M14 7h5m-5 6h5"/></g>
    <path class="socket" d="M30 4h5a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-5Z"/>
    <path class="joined" d="M-3 10h16m18 0h16M22 4v12"/>
    </svg>`));
  const heading = h('div', 'wheel-heading', h('span', 'th', 'Wheel'), action);
  const device = h('select');
  device.setAttribute('aria-label', 'Input device');
  heading.append(device);
  const tiles = { steer: tile('steer', 'Steering'), brake: tile('brake', 'Brake'), gas: tile('gas', 'Throttle') };
  const keys = bindings.map((k, i) => {
    const status = h('span'), el = h('button', 'wheel-bind', ['+', '−'][i], status);
    el.dataset.bind = k;
    el.title = ['Assign upshift paddle', 'Assign downshift paddle'][i];
    el.setAttribute('aria-label', el.title);
    el.onclick = () => {
      listening = listening === k ? null : k;
      released = !selected()?.buttons.some(b => b.pressed);
    };
    return { el, status, k };
  });
  const gears = h('div', 'wheel-gears', 'Paddles', keys[0].el, keys[1].el, mode);
  const pads = () => Array.from(usb.devices()).filter((g): g is Gamepad => !!g?.connected);
  const selected = () => pads().find(g => g.index === Number(device.value));
  let setup: Calibration | null = null, signature = '', dirty = false;
  let listening: Binding | null = null, released = false, waiting = false;
  function persist() {
    if (!setup?.result) return;
    saveWheel({ ...setup.result });
    dirty = false;
  }
  function start(g = selected()) {
    setup = g && calibrated(g) ? new Calibration(g, wheelProfile()!) : null;
    dirty = false; listening = null;
    if (g?.id === usb.usbId && !setup) { setup = new Calibration(g, usb.defaults); persist(); }
  }
  function begin(control?: Control) {
    const g = selected();
    if (!g || control && !setup?.result) return;
    setup = new Calibration(g, control ? setup!.result! : undefined, control);
    dirty = true; listening = null;
  }
  for (const k of Object.keys(tiles) as Control[]) tiles[k].el.onclick = () => begin(k);
  device.onchange = () => start();
  action.onclick = async () => {
    if (dirty || listening) { start(); return; }
    if (usb.connected()) { usb.disconnect(); return; }
    const g = selected();
    if (setup) return;
    // A G29 can appear as an unconfigured Gamepad before the USB picker opens.
    if (usb.supported() && (!g || /\bG29\b|046d.*c24f/i.test(g.id) || g.mapping === 'standard')) {
      waiting = true;
      try { await usb.connect(); }
      catch { if (g && isWheel(g)) begin(); }
      finally { waiting = false; }
    } else if (g) begin();
  };
  const text = (e: HTMLElement, s: string) => { if (e.textContent !== s) e.textContent = s; };
  function update() {
    const all = pads(), list = JSON.stringify(all.map(g => [g.index, g.id, g.axes.length, g.buttons.length]));
    if (list !== signature) {
      signature = list;
      const previous = device.value ? selected() : undefined;
      const preferred = all.find(g => g.id === usb.usbId) ?? previous ?? all.find(calibrated) ?? all.find(isWheel) ?? all[0];
      device.replaceChildren(...all.map(g => new Option(g.id, String(g.index))));
      if (preferred) device.value = String(preferred.index);
      device.hidden = all.length < 2;
      start(preferred);
    }
    const g = all.find(g => g.index === Number(device.value));
    if (g) setup?.sample(g);
    const p = setup?.draft, ready = setup?.result, active = setup?.active;
    const r = g && ready ? readWheel(ready, g) : null;
    const neutral = !r || (!r.gas && !r.brake && !r.hand && !r.up && !r.down && Math.abs(r.steer) <= .12);
    if (dirty && ready && neutral) persist();
    if (g && ready && listening) {
      const presses = g.buttons.flatMap((b, i) => b.pressed ? [i] : []);
      if (!presses.length) released = true;
      if (released && presses.length === 1) {
        const i = presses[0], candidate = { ...ready, [listening]: ready[listening] === i ? undefined : i };
        if (valid(candidate)) { Object.assign(ready, candidate); if (!dirty) persist(); listening = null; }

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

    for (const t of Object.values(tiles)) t.el.disabled = dirty || !ready || !neutral || !!listening;
    for (const { el, status, k } of keys) {
      const i = p?.[k];
      el.disabled = dirty || !ready;
      text(status, listening === k ? '…' : '');
      el.classList.toggle('bound', i !== undefined);
      el.classList.toggle('engaged', listening === k || !!r?.[k]);
    }
    const pending = usb.connected() && !all.some(g => g.id === usb.usbId);
    const label = waiting || pending ? 'Connecting…' : !setup ? 'Connect wheel' : dirty ? 'Calibrating wheel' : 'Wheel connected';
    if (action.getAttribute('aria-label') !== label) {
      action.title = setup && !dirty ? '' : label;
      action.setAttribute('aria-label', label);
      action.classList.toggle('connected', label === 'Wheel connected');
    }
    action.disabled = waiting || !!setup && !dirty && !usb.connected();
    if (dirty) action.title = 'Cancel calibration';
    else if (usb.connected() && !pending) action.title = 'Disconnect wheel';
    mode.hidden = !ready || dirty || (p?.up === undefined && p?.down === undefined);
    text(mode, gearbox() === 'auto' ? 'Auto' : 'Manual');
  }
  return { heading, update, capturing: () => !!listening || dirty,
    cells: [tiles.gas.el, tiles.brake.el, tiles.steer.el, null, gears] };
}
