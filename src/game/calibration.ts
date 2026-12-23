import { channels, travel, valid, type Profile, type Travel } from './wheel.ts';

export type Control = 'steer' | 'brake' | 'gas';
const span = (t: Travel) => t.end - t.rest;
const distance = (t: Travel) => Math.abs(span(t));
const opposite = (a: Travel, b: Travel) => a.channel === b.channel && span(a) * span(b) < 0;

/** One neutral reading. Follow each movement to its peak and accept it on release.
 * Keep a separate draft so Back never changes a working setup. */
export class Calibration {
  readonly draft: Partial<Profile>;
  private rest: number[];
  active: Control | null;
  error = '';

  constructor(g: Gamepad, saved?: Profile, redo?: Control) {
    this.rest = channels(g);
    this.draft = saved ? { ...saved } : { id: g.id, axes: g.axes.length, buttons: g.buttons.length };
    this.active = redo ?? (saved ? null : 'steer');
    if (redo === 'steer') { delete this.draft.left; delete this.draft.right; }
    else if (redo) {
      delete this.draft[redo];
      // Two halves of a combined pedal axis must keep exactly the same zero despite jitter.
      const other = redo === 'gas' ? saved?.brake : saved?.gas;
      if (other && Math.abs(this.rest[other.channel] - other.rest) < .065) this.rest[other.channel] = other.rest;
    }
  }

  get result(): Profile | null {
    return !this.active && valid(this.draft as Profile) ? this.draft as Profile : null;
  }

  sample(g: Gamepad) {
    const p = this.draft, step = this.active;
    if (!step) return;
    const now = channels(g);
    if (!now.every(Number.isFinite)) return;
    const atRest = (t: Travel) => Math.abs(now[t.channel] - t.rest) <= Math.min(.065, distance(t) * .1);
    if (step === 'steer') {
      const t = travel(this.rest, now, g.axes.length);
      if (!p.left && t) {
        if ([p.brake, p.gas].some(v => v?.channel === t.channel)) { this.error = 'Turn the wheel with both pedals released.'; return; }
        p.left = t; this.error = '';
      }
      if (!p.left) return;
      if (t && t.channel === p.left.channel) {
        if (opposite(p.left, t)) {
          if (!p.right || distance(t) > distance(p.right)) p.right = t;
        } else if (distance(t) > distance(p.left)) p.left = t;
      }
      if (p.right && atRest(p.left)) this.active = p.brake && p.gas ? null : 'gas';
      return;
    }
    const other = step === 'gas' ? p.brake : p.gas;
    const t = travel(this.rest, now);
    if (t && t.channel !== p.left?.channel) {
      if (other && other.channel === t.channel && !opposite(t, other)) {
        this.error = 'That pedal is already assigned. Try the other one.'; return;
      }
      if ([p.up, p.down, p.hand].includes(t.channel - g.axes.length)) {
        this.error = 'That button is already assigned.'; return;
      }
      const old = p[step];
      if (!old || (old.channel === t.channel && distance(t) > distance(old))) p[step] = t;
      this.error = '';
    }
    if (p[step] && atRest(p[step])) this.active = p.brake && p.gas ? null : 'brake';
  }
}
