import { toast } from '../ui/kit.js';

export const notifyOn = () => localStorage.getItem('hq-notify') === '1' && 'Notification' in window && Notification.permission === 'granted';

export async function setNotify(on) {
  if (!on) { localStorage.setItem('hq-notify', '0'); return false; }
  if (!('Notification' in window)) { toast('This browser has no desktop notifications.', 'error'); return false; }
  if (await Notification.requestPermission() !== 'granted') {
    toast('Notifications are blocked — allow them for this site in the browser, then try again.', 'error');
    return false;
  }
  localStorage.setItem('hq-notify', '1');
  toast('Notifications on: sessions waiting for you, build results, finished fetches (while this tab is in the background).');
  return true;
}

export function notify(title, body = '', href = '', tone = '') {
  if (notifyOn() && document.hidden) {
    const n = new Notification(title, { body, tag: title });
    n.onclick = () => { focus(); if (href) location.hash = href; n.close(); };
    return;
  }
  toast(body ? `${title} — ${body}` : title, tone);
}
