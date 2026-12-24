export const sources = [
  { id: 'cbcnews', name: 'CBC News', domain: 'cbc.ca', needsAccessibleTitles: true },
  { id: 'torontostar', name: 'Toronto Star', domain: 'thestar.com' },
  { id: 'nationalpost', name: 'National Post', domain: 'nationalpost.com', needsAccessibleTitles: true },
];

export const archive = new URL('../data/archive/', import.meta.url);

export function archiveItem(source) {
  return `${source.id}-2026`;
}

export function archiveInventory(source) {
  return new URL(`${source.id}.metadata.json`, archive);
}

export function capturePattern(source) {
  return new RegExp(`^${source.id}-(2026-\\d{2}-\\d{2})T[\\d:.+-]+\\.hyperlinks\\.json$`);
}

export function accessibilityName(capture) {
  return capture.replace(/\.hyperlinks\.json$/, '.accessibility.json');
}
