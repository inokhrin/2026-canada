import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { archiveItem, sources } from './sources.mjs';

const templateFile = new URL('./page.html', import.meta.url);
const dataFile = new URL('../data/headlines.json', import.meta.url);
const coverageFile = new URL('../data/coverage.json', import.meta.url);
const siteRoot = new URL('../', import.meta.url);
const docs = new URL('docs/', siteRoot);
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const dailyOutletLimit = 3;

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, character => htmlEntities[character]);
}

function renderHeadline(headline) {
  // Keep closing quotes with the preceding character even during emergency wrapping.
  return headline.split(/(\S\p{M}*['"’”»]+(?=$|[\s.,;:!?…\)\]]))/gu)
    .map((part, index) => index % 2
      ? `<span class="quoted-ending">${escapeHtml(part)}</span>` : escapeHtml(part))
    .join('');
}

function validate(record, index) {
  const { date, headline, url, outlet, leadRank, kicker } = record ?? {};
  const timestamp = typeof date === 'string' ? Date.parse(date) : NaN;
  const prefix = `Headline ${index + 1}`;
  if (!/^2026-\d{2}-\d{2}$/.test(date) || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== date) {
    throw new Error(`${prefix}: expected a valid 2026 date (YYYY-MM-DD).`);
  }
  if (typeof headline !== 'string' || !headline.trim()) {
    throw new Error(`${prefix}: missing headline text.`);
  }

  const articleUrl = typeof url === 'string' ? URL.parse(url) : null;
  const source = sources.find(({ id }) => id === outlet);
  if (!source || articleUrl?.protocol !== 'https:' ||
      ![source.domain, `www.${source.domain}`].includes(articleUrl.host) ||
      articleUrl.username || articleUrl.password || articleUrl.pathname === '/') {
    throw new Error(`${prefix}: expected a direct HTTPS link matching the article's outlet.`);
  }

  return {
    date,
    source,
    headline: headline.trim(),
    url: articleUrl.href,
    articleKey: `${outlet}:${articleUrl.pathname.replace(/\/$/, '')}`,
    leadRank: Number.isSafeInteger(leadRank) && leadRank > 0 ? leadRank : Number.MAX_SAFE_INTEGER,
    isOpinion: /^\/opinion(?:\/|$)/i.test(articleUrl.pathname) ||
      (outlet === 'cbcnews' && /^(?:opinion|first person)$/i.test(kicker)),
  };
}

function selectDailyHeadlines(headlines) {
  const seen = new Set();
  const byOutletDay = new Map();
  for (const item of headlines) {
    if (item.isOpinion || seen.has(item.articleKey)) continue;
    seen.add(item.articleKey);

    const key = `${item.date}:${item.source.id}`;
    if (!byOutletDay.has(key)) byOutletDay.set(key, []);
    byOutletDay.get(key).push(item);
  }

  const selected = new Set();
  for (const items of byOutletDay.values()) {
    // Stable sorting breaks equal ranks by capture order and supports older data without ranks.
    items.sort((a, b) => a.leadRank - b.leadRank);
    for (const item of items.slice(0, dailyOutletLimit)) selected.add(item);
  }
  return headlines.filter(item => selected.has(item));
}

function renderFilters(headlines) {
  const activeSources = new Set(headlines.map(({ source }) => source.id));
  if (!activeSources.size) return '';
  const filters = sources.filter(({ id }) => activeSources.has(id)).map(({ id, name }) =>
    `      <label data-outlet="${id}"><input id="show-${id}" type="checkbox" checked> ${name}</label>`);
  return `    <fieldset class="outlet-filter">
      <legend class="visually-hidden">Show headlines from</legend>
${filters.join('\n')}
    </fieldset>`;
}

function render(template, headlines) {
  const months = new Map();
  for (const item of headlines) {
    const id = item.date.slice(0, 7);
    if (!months.has(id)) months.set(id, []);
    months.get(id).push(item);
  }

  const navigation = [];
  const sections = [];
  for (const [id, items] of months) {
    const month = monthFormat.format(new Date(`${id}-01`));
    const outlets = [...new Set(items.map(({ source }) => source.id))].join(' ');
    const filter = `class="filter-month" data-outlets="${outlets}"`;
    navigation.push(`<li ${filter}><a href="#${id}">${month}</a></li>`);

    const tiles = items.map(({ headline, url, source }) =>
      `        <li data-outlet="${source.id}"><a href="${escapeHtml(url)}">${renderHeadline(headline)}<span class="visually-hidden"> (${source.name})</span></a></li>`);
    sections.push(`    <section ${filter} aria-labelledby="${id}">
      <h2 id="${id}">${month}</h2>
      <ul class="headlines" role="list">
${tiles.join('\n')}
      </ul>
    </section>`);
  }

  const nav = navigation.length > 1
    ? `<nav class="month-nav" aria-label="Jump to a month"><ul>${navigation.join('')}</ul></nav>`
    : '';
  const controls = headlines.length
    ? `  <div class="headline-controls">\n${renderFilters(headlines)}${nav ? `\n    ${nav}` : ''}\n  </div>\n`
    : '';
  const content = sections.join('\n') || '    <p class="empty-grid">No homepage headlines have been imported yet.</p>';
  return {
    html: template.replace('  <!-- HEADLINE_CONTROLS -->\n', () => controls)
      .replace('    <!-- HEADLINES -->', () => content),
    count: headlines.length,
  };
}

function renderOutletCoverage(source, coverage) {
  const months = new Map();
  let covered = 0;
  for (const { date, usable } of coverage.days) {
    const id = date.slice(0, 7);
    if (!months.has(id)) months.set(id, { total: 0, missing: [] });
    const month = months.get(id);
    month.total += 1;
    if (usable) covered += 1;
    else month.missing.push(Number(date.slice(8)));
  }

  const lines = [...months].map(([id, { total, missing }]) => {
    const month = monthFormat.format(new Date(`${id}-01`));
    const gaps = missing.length ? missing.join(', ') : '—';
    return `        <tr><th scope="row">${month}</th><td>${total - missing.length} / ${total}</td><td>${gaps}</td></tr>`;
  });
  return `      <details class="outlet-coverage">
        <summary>${source.name}: ${covered} of ${coverage.days.length} days through ${escapeHtml(coverage.through)}</summary>
        <p><a href="https://archive.org/details/${archiveItem(source)}">View ${source.name} captures</a></p>
        <table aria-label="${source.name} archive coverage by month">
          <thead><tr><th scope="col">Month</th><th scope="col">Days covered</th><th scope="col">Days missing</th></tr></thead>
          <tbody>
${lines.join('\n')}
          </tbody>
        </table>
      </details>`;
}

function renderCoverage(coverage) {
  if (!coverage?.outlets) return '';
  const byOutlet = coverage.outlets;
  const details = sources.filter(source => byOutlet[source.id]).map(source =>
    renderOutletCoverage(source, byOutlet[source.id]));
  return `    <details class="coverage">
      <summary>Archive coverage by outlet</summary>
${details.join('\n')}
    </details>`;
}

try {
  const [template, input, coverage] = await Promise.all([
    readFile(templateFile, 'utf8'),
    readFile(dataFile, 'utf8'),
    readFile(coverageFile, 'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }),
  ]);
  const records = JSON.parse(input);
  if (!Array.isArray(records)) throw new Error('data/headlines.json must contain an array.');

  const headlines = selectDailyHeadlines(records.map(validate).sort((a, b) => a.date.localeCompare(b.date)));
  const { html, count } = render(template.replace('    <!-- ARCHIVE_COVERAGE -->',
    () => renderCoverage(coverage)), headlines);
  for (const directory of [siteRoot, docs]) {
    const temporaryFile = new URL(`index.${process.pid}.tmp`, directory);
    await writeFile(temporaryFile, html, 'utf8');
    await rename(temporaryFile, new URL('index.html', directory));
  }
  const temporaryStyles = new URL(`styles.${process.pid}.tmp`, docs);
  await copyFile(new URL('styles.css', siteRoot), temporaryStyles);
  await rename(temporaryStyles, new URL('styles.css', docs));
  console.log(`Wrote index.html and docs/index.html with ${count} headline(s) and refreshed docs/styles.css.`);
} catch (error) {
  console.error(`Could not build index.html: ${error.message}`);
  process.exitCode = 1;
}
