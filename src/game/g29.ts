/** Input only. Some browsers expose the G29 as a joystick through WebHID but never as a Gamepad. */
import type { Profile } from './wheel.ts';
const filter = { vendorId: 0x046d, productId: 0xc24f, usagePage: 1, usage: 4 };
interface Device extends EventTarget {
  vendorId: number; productId: number; collections: { usagePage: number; usage: number }[];
  open(): Promise<void>; close(): Promise<void>;
}
interface HID extends EventTarget {
  requestDevice(options: { filters: typeof filter[] }): Promise<Device[]>;
}
const hid = () => (navigator as Navigator & { hid?: HID }).hid;
export const supported = () => !!hid()?.requestDevice;
export const usbId = 'Logitech G29 · USB';
export const defaults: Profile = {
  id: usbId, axes: 3, buttons: 24, up: 4, down: 5,
  left: { channel: 0, rest: 0, end: -1 }, right: { channel: 0, rest: 0, end: 1 },
  gas: { channel: 1, rest: 0, end: 1 }, brake: { channel: 2, rest: 0, end: 1 },
};
export function decode(data: DataView) {
  if (data.byteLength < 9 || data.byteLength > 16) return null;
  const position = data.getUint16(4, true) - 32768;
  return { axes: [position / (position < 0 ? 32768 : 32767), 1 - data.getUint8(6) / 255, 1 - data.getUint8(7) / 255],
    bits: data.getUint32(0, true) >>> 4 };
}
let close: (() => void) | undefined, pad: Gamepad | null = null;
export const connected = () => !!close;
export const disconnect = () => close?.();
export const duplicate = (g: Gamepad) => connected() && /\bG29\b|046d.*c24f/i.test(g.id);
export function devices() {
  const native = navigator.getGamepads?.() ?? [];
  if (!connected()) return native;
  const list = Array.from(native, g => g && duplicate(g) ? null : g);
  if (pad) list[pad.index] = pad;
  return list;
}
export async function connect() {
  const api = hid();
  if (!api || connected()) return;
  const choices = await api.requestDevice({ filters: [filter] });
  const device = choices.find(d => d.vendorId === filter.vendorId && d.productId === filter.productId &&
    d.collections.some(c => c.usagePage === 1 && c.usage === 4));
  if (!device) return;
  const buttons = Array.from({ length: defaults.buttons }, () => ({ value: 0, pressed: false, touched: false }));
  const axes = [0, 0, 0];
  const input = (event: Event) => {
    const report = decode((event as Event & { data: DataView }).data);
    if (!report) return;
    for (let i = 0; i < axes.length; i++) axes[i] = report.axes[i];
    buttons.forEach((b, i) => { b.pressed = b.touched = !!(report.bits & (1 << i)); b.value = +b.pressed; });
    // Keep the virtual slot outside the browser's native slots and wait for real data before arming.
    pad ??= { id: usbId, index: 32, connected: true, mapping: '', buttons, axes } as unknown as Gamepad;
  };
  const lost = (e: Event) => { if ((e as Event & { device: Device }).device === device) disconnect(); };
  close = () => {
    close = undefined; pad = null;
    device.removeEventListener('inputreport', input);
    api.removeEventListener('disconnect', lost);
    window.removeEventListener('pagehide', disconnect);
    void device.close().catch(() => {});
  };
  device.addEventListener('inputreport', input);
  api.addEventListener('disconnect', lost);
  window.addEventListener('pagehide', disconnect);
  try { await device.open(); } catch (e) { disconnect(); throw e; }
}
