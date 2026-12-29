// Line icons on a 24 x 24 grid, drawn for this extension.
const PATHS = {
  friends: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.3M15.5 4.8a3.5 3.5 0 0 1 0 6.4',
  family: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M9.5 20v-6h5v6',
  group: 'M5.5 21V4M5.5 4.5H19l-3.5 4.5 3.5 4.5H5.5',
  settings: 'M4 7h8M18 7h2M4 17h2M12 17h8M15 4.5v5M9 14.5v5',
  chevron: 'm14.5 6-6 6 6 6',
  panel: 'M4 5h16v14H4zM10 5v14',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
  import: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14',
  star: 'm12 3.5 2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9l-5.3 2.8 1.1-5.9-4.3-4.1 5.9-.8z',
  stop: 'M7 7h10v10H7z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  sort: 'M7 5v14M4 16l3 3 3-3M13 6h7M13 12h5M13 18h3',
  tag: 'M4 4h8l8 8-8 8-8-8zM8.5 8.5h.01',
  calendar: 'M5 6h14v14H5zM5 10.5h14M9 3.5V7M15 3.5V7M9.5 15l2 2 3.5-3.5',
  library: 'M5 4v16M9.5 4v16M14 4.5l5 15',
  copy: 'M9 9h11v12H9zM15 6V3H4v12h2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
  beta: 'M9 3h6M10 3v7l-6 9a1.4 1.4 0 0 0 1.2 2h13.6a1.4 1.4 0 0 0 1.2-2l-6-9V3M8 14h8',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  all: 'M4 12.5l5 5L20 6.5',
  none: 'M5 5h14v14H5zM9 9l6 6M15 9l-6 6',
  add: 'M12 5v14M5 12h14',
  trash: 'M4.5 7h15M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5',
  theme: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 4v16M15 7v10M18 9v6',
  language: 'M4 6h10M9 4v2M12 6c-1 4-4 7-7.5 8.5M6.5 9.5c1.2 2 3.5 4 6 5M12.5 20l4-9 4 9M14 17h5',
  globe: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5',
  info: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 11v5.5M12 7.7h.01',
  alert: 'M12 4 2.8 20h18.4zM12 10v4.5M12 17.2h.01',
  thumb: 'M7 11v9H4v-9zM7 11l4-7c1.5 0 2.3 1 2 2.5L12.4 10H18a2 2 0 0 1 2 2.4l-1.2 6a2 2 0 0 1-2 1.6H7',
  adult: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6',
  signin: 'M14 4h5v16h-5M4 12h11M11 8l4 4-4 4',
  data: 'M5 6c0-1.4 3-2.5 7-2.5s7 1.1 7 2.5-3 2.5-7 2.5S5 7.4 5 6M5 6v12c0 1.4 3 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3 2.5 7 2.5s7-1.1 7-2.5',
  store: 'M4.5 10v10h15V10M3.5 10l2-6h13l2 6zM10 20v-5h4v5',
};

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
