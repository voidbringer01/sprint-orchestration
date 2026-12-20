export function pinContext(text, start, end, note) {
  const next = text.slice(0, start) + text.slice(end) + '\n\nPinned context\n' + note.trim();
  return note.trim() && next.length <= 8000 ? next : null;
}
