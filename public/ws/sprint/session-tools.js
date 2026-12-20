export function pinContext(text, start, end, note) {
  const next = text.slice(0, start) + text.slice(end) + '\n\nPinned context\n' + note.trim();
  return note.trim() && next.length <= 8000 ? next : null;
}

export function localServer(port, hqPort) {
  if (!/^[1-9]\d{3,4}$/.test(port) || port < 1024 || port > 65535 || Number(port) === Number(hqPort)) return null;
  return 'http://127.0.0.1:' + port;
}
