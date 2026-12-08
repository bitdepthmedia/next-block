const paths = {
  play: '<path fill="currentColor" stroke="none" d="M6 3.8v16.4a1 1 0 0 0 1.5.85l13-8.2a1 1 0 0 0 0-1.7l-13-8.2A1 1 0 0 0 6 3.8Z"/>',
  pause: '<path stroke-width="4" d="M8 5v14m8-14v14"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm13.5-.8a5.7 5.7 0 0 1 0 7.6m2.8-10.7a10 10 0 0 1 0 13.8"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zm13-1 6 8m0-8-6 8"/>',
  gear: '<path d="m9.7 3 .6-1h3.4l.6 2 1.7.8 2-.5 1.8 2.8-1.3 1.6.2 2 1.6 1.4-1 3.2-2 .3-1.3 1.4-.2 2.1-3.1 1.2-1.6-1.4-1.9.1-1.6 1.3-2.9-1.7.4-2-1-1.7-2-.6v-3.4l2-.6.9-1.7-.5-2 2.8-1.8 1.8 1z"/><circle cx="11.7" cy="11.6" r="3.2"/>',
  settings:
    '<path d="M4 7h8m5 0h3M4 17h3m5 0h8"/><circle cx="14.5" cy="7" r="2.5"/><circle cx="9.5" cy="17" r="2.5"/>',
  blocks: '<path d="m12 2 8 4.5v9L12 20l-8-4.5v-9zM4 6.5l8 4.5 8-4.5M12 11v9"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  layers: '<path d="m3 8 9-5 9 5-9 5zm1 4.5 8 4.5 8-4.5m-16 4 8 4.5 8-4.5"/>',
  fee: '<path d="M3 17.5 9 12l4 3 7-10m-6 .5h6v6"/>',
  down: '<path d="m7 9.5 5 5 5-5"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 10v6m0-9v.1"/>',
  keys: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  external:
    '<path d="M13 4h7v7m-1.3-5.7L10 14m-1-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/>',
  pulse: '<path d="M2 13h5l3-7 4 13 3-8 2 2h3"/>',
  cup: '<path d="M7 3h10v5c0 4-2.4 7-5 7s-5-3-5-7zm0 2H3v2c0 3 2 5 5 5m9-7h4v2c0 3-2 5-5 5m-4 3v5m-5 1h10"/>',
  book: '<path d="M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1zm0 0v14"/>',
  mine: '<path d="M4 17h16M5 13l4-6 3 4 2-2 5 6M17 4v3m-1.5-1.5h3"/>',
  enter: '<path d="M20 5v8H4m5-5-5 5 5 5"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  bitcoin:
    '<path d="M7.5 6h7a3 3 0 0 1 0 6h-6m0 0h7a3 3 0 0 1 0 6h-8m2-12v12M11 3v3m4-3v3m-4 12v3m4-3v3"/>',
  rotate: '<path d="M4.8 10A7.5 7.5 0 1 1 6 18m-2-5 .5-5L9 10"/>',
  chart: '<path d="M4 20h17M7 16v-4m5 4V8m5 8V4"/>',
  expand: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  swap: '<path d="M3 7h15m-4-4 4 4-4 4m7 6H6m4-4-4 4 4 4"/>',
  signal: '<path d="M4 17v2m5-7v7m5-12v12m5-17v17"/>',
  share: '<path d="M12 16V3m-4 4 4-4 4 4M6 12H4v8h16v-8h-2"/>',
};
export const icon = (name, size = 18) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
  (paths[name] ?? '') +
  '</svg>';
export function escapeHTML(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
}
