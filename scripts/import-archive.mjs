import { readFile, rename, writeFile } from 'node:fs/promises';
import { accessibilityName, archive, archiveInventory, archiveItem, capturePattern, sources } from './sources.mjs';

const data = new URL('../data/', import.meta.url);
const cbcArticle = /^\/(?:news|sports)\/.+[19]\.\d+\/?$/;
const starArticle = /\/article_[a-f0-9-]{36}\.html$/i;
const postArticle = /^\/(?:news|opinion|sports|feature|longreads|modern-life|life|arts|entertainment|health|business|shopping-essentials)\/[^/]+/;
const cbcKickers = [
  'CBC Explains', 'CBC Investigates', 'Developing', 'Breaking', 'Updated', 'Analysis', 'Opinion',
  'Exclusive', 'Explainer', 'First Person', 'The Buzzer', 'Go Public', 'Marketplace',
  'Canadian Product,? Eh\\?', 'Stories from Sandwich', 'Video', 'New Podcast', 'Live Updates',
  'New', 'News', 'SHORT TRACK', 'SPEED SKATING', 'CURLING',
];
const cbcPackageLabels = [
  'THE FIFTH ESTATE', 'THE ROYAL FASCINATOR', 'CANADA-CHINA TALKS', 'ARTEMIS II MISSION',
  'FAR SIDE OF MOON VIEW', 'AIR TRAVEL COSTS', 'FIFA WORLD CUP 2026', 'VENEZUELA EARTHQUAKES',
  'CANADA-U\\.S\\. TRADE WAR', '2026 EMMY AWARDS', 'CANADA-EUROPE TIES',
];
const cbcAccessibleKickers = [...cbcKickers.map(label => label.toUpperCase()), ...cbcPackageLabels];
const cbcRawKickers = [...new Set([...cbcKickers, ...cbcAccessibleKickers])].join('|');
const cbcKicker = new RegExp(`^(?:${cbcRawKickers})(?=$|[\\p{Lu}\\d'"‘“])`, 'u');
const cbcAccessibleKicker = new RegExp(`^(?:${cbcAccessibleKickers.join('|')})(?: |$)`, 'u');
const cbcPackageLabel = new RegExp(`^(?:${cbcPackageLabels.join('|')})$`, 'u');
const cbcTimestamp = /^(?:\d+ (?:minutes?|hours?|days?) ago|(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(?:, \d{4})?)$/i;

function textOnOneLine(text) {
  return text.trim().replace(/\s+/g, ' ');
}

function positionedArticles(links, { domain }, articlePath) {
  const articles = [];
  for (const { text, url, top, left, right, bottom } of links) {
    const article = URL.parse(url);
    if (article?.protocol !== 'https:' || ![domain, 'www.' + domain].includes(article.host) ||
        article.hash || !articlePath.test(article.pathname) || left < 0 || top < 100 ||
        right - left < 125 || bottom - top < 20) continue;

    const headline = textOnOneLine(text);
    if (headline.length < 12 || /<\/?[a-z][^>]*>/i.test(headline)) continue;
    article.search = '';
    articles.push({ headline, url: article.href, left, top, right, width: right - left });
  }
  return articles.sort((a, b) => a.top - b.top || a.left - b.left);
}

function accessibleNames(node) {
  if (!node) return [];
  const name = ['link', 'heading'].includes(node.role) && typeof node.name === 'string'
    ? [textOnOneLine(node.name)] : [];
  return name.concat(...(node.children ?? []).map(accessibleNames));
}

function cbcMetadataMatches(raw, accessible) {
  const fields = raw.split('|').map(field => field.trim()).filter(Boolean);
  if (!cbcTimestamp.test(fields.at(-1) ?? '')) return false;
  const metadata = fields.join(' ').replace(/ -\s*/g, ' ').toLowerCase();
  return metadata === accessible.replace(/ open for comments$/i, '').toLowerCase();
}

function cbcFeedTitle(text, names, hadPackageLabel) {
  const matches = [];
  for (const name of names) {
    if (name.length < 16) continue;
    if (name.length < text.length && text.startsWith(name) && text[name.length] !== ' ') {
      matches.push(name);
      continue;
    }
    // The hyperlink text runs the title into the summary or metadata;
    // the accessibility tree inserts a space between those elements.
    let boundary = 0;
    while (boundary < text.length && text[boundary] === name[boundary]) boundary += 1;
    if (boundary < 16 || name[boundary] !== ' ') continue;
    const rawTail = text.slice(boundary);
    const accessibleTail = name.slice(boundary + 1);
    // Package cards can run straight into a section/date suffix instead of a summary.
    if (rawTail.slice(0, 8) === accessibleTail.slice(0, 8) ||
        (hadPackageLabel && cbcMetadataMatches(rawTail, accessibleTail))) {
      matches.push(text.slice(0, boundary));
    }
  }
  return matches.sort((a, b) => b.length - a.length)[0];
}

function cbcLeads(links, source, names) {
  const articles = positionedArticles(links, source, cbcArticle).filter(({ right }) => right <= 970);
  const hero = articles.find(({ left, top, width }) => left < 40 && top <= 320 && width >= 780);
  const feed = articles.find(({ left, top, width }) =>
    left < 40 && top < 1150 && width >= 550 && width < 675);
  const accessibleTitles = names.map(name => name.replace(cbcAccessibleKicker, ''));
  const leads = [];
  for (const article of articles) {
    const { headline, left, top, width } = article;
    const featured = hero && top >= hero.top && top < (feed?.top ?? hero.top + 700) &&
      width < 540 && headline.endsWith('January 1, 1970');
    const inFirstFeedRows = feed && top >= feed.top && (left >= 630
      ? top <= feed.top + 390
      : left < 40 && width >= 550 && width < 675 && top <= feed.top + 400);
    const kicker = cbcKicker.exec(headline)?.[0] ?? '';
    const text = headline.slice(kicker.length);
    let title;
    if (article === hero) title = text;
    else if (featured) title = text.replace(/January 1, 1970$/, '').trim();
    else if (inFirstFeedRows) title = cbcFeedTitle(text, accessibleTitles, cbcPackageLabel.test(kicker));
    if (title) leads.push({ ...article, headline: title, kicker });
  }
  return leads;
}

function starLeads(links, source) {
  const articles = positionedArticles(links, source, starArticle);
  // The newer layout stacks the lead cards along the left edge.
  const stacked = articles.filter(({ left, top, right }) =>
    left >= 45 && left < 78 && top >= 140 && right <= 850);
  if (stacked[0]?.top < 350) {
    return stacked.filter(({ top }) => top <= stacked[0].top + 1100).slice(0, 4);
  }

  // A full-width breaking-news package can replace the normal central hero.
  const breaking = articles.find(({ left, top, width }) =>
    top >= 370 && top < 750 && ((left >= 80 && left < 110 && width >= 300) ||
      (left >= 630 && left < 710 && width >= 360)));
  if (breaking) return starPackage(articles, breaking);

  const hero = articles.find(({ left, top, width }) =>
    left >= 320 && left < 390 && top >= 660 && top <= 1100 && width >= 360);
  const rail = articles.filter(({ left, top, width }) =>
    left >= 80 && left < 110 && top >= 400 && top <= (hero?.top ?? 850) + 220 && width < 270);
  if (hero) return [hero, ...rail.slice(0, 3)];
  if (rail.length) return rail.slice(0, 3);

  // A large feature image can push the first title below the usual lead block.
  const feature = articles.find(({ left, top, width }) =>
    left >= 80 && left < 150 && top <= 1450 && width >= 680);
  return feature ? starPackage(articles, feature) : [];
}

function starPackage(articles, lead) {
  const row = articles.find(({ left, top }) =>
    left >= 80 && left < 150 && top > lead.top + 100 && top <= lead.top + 680);
  return [lead, ...articles.filter(({ top }) => row && Math.abs(top - row.top) < 4)];
}

function postLeads(links, source, names) {
  const articles = positionedArticles(links, source, postArticle);
  const masthead = links.find(({ text, left, top, right }) =>
    text.trim() === 'National Post' && left > 40 && top > 200 && right - left > 1100);
  const plainTitle = text => text.replace(/^Subscriber only\. /i, '');
  if (masthead) {
    const upperCards = articles.filter(({ top }) =>
      top >= masthead.bottom + 350 && top <= masthead.bottom + 1250);
    const hero = upperCards.find(({ left, width }) => left >= 45 && left < 66 && width >= 530);
    const side = upperCards.filter(({ left, top, width }) =>
      left >= 830 && width >= 230 && top <= (hero?.top ?? masthead.bottom + 800) + 360).slice(0, 2);
    const below = hero ? upperCards.filter(({ top, left, width }) =>
      top > hero.top && top < hero.top + 420 && left < 830 && width >= 235 && width < 530).slice(0, 2) : [];
    return [hero, ...side, ...below].filter(Boolean).map(article =>
      ({ ...article, headline: plainTitle(article.headline) }));
  }

  // In the earlier layout, the narrow top strip and right opinion rail
  // sit outside the main news block. The central card also includes a summary.
  const hero = articles.find(({ left, top, width }) =>
    left >= 340 && left < 410 && top >= 650 && top < 1070 && width >= 395);
  const rail = articles.filter(({ left, top, width }) =>
    left >= 20 && left < 35 && top >= 310 && top < 1100 && width >= 250).slice(0, 4);
  const cards = articles.filter(({ left, top, width }) =>
    left >= 340 && left < 630 && top >= 900 && top <= (hero?.top ?? 800) + 390 &&
    width >= 165 && width < 240).slice(0, 2);
  const leads = [...rail, ...cards].map(article => ({ ...article, headline: plainTitle(article.headline) }));
  if (hero) {
    const text = plainTitle(hero.headline);
    const title = names.map(plainTitle).filter(name => name.length >= 16 && text.startsWith(name + ' '))
      .sort((a, b) => b.length - a.length)[0];
    if (title) leads.unshift({ ...hero, headline: title });
  }
  return leads;
}

const leadSelectors = { cbcnews: cbcLeads, torontostar: starLeads, nationalpost: postLeads };

async function writeJson(name, value) {
  const temporary = new URL(`${name}.${process.pid}.tmp`, data);
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await rename(temporary, new URL(name, data));
}

async function importSource(source) {
  const inventory = JSON.parse(await readFile(archiveInventory(source), 'utf8'));
  const pattern = capturePattern(source);
  const captures = inventory.files.flatMap(({ name }) => {
    const match = pattern.exec(name);
    return match ? [{ name, date: match[1] }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name));
  const through = captures.at(-1)?.date;
  if (!through) throw new Error(`${source.name}: no dated hyperlink captures in the inventory.`);

  const days = new Map();
  for (const day = new Date('2026-01-01'); day.toISOString().slice(0, 10) <= through;
    day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    days.set(date, { date, listed: 0, read: 0, usable: 0 });
  }

  const stories = new Map();
  let unread = 0;
  let missingAccessibility = 0;
  const archiveDownload = `https://archive.org/download/${archiveItem(source)}/`;
  for (const { name, date } of captures) {
    const day = days.get(date);
    day.listed += 1;
    let links;
    try {
      links = JSON.parse(await readFile(new URL(`./${name}`, archive), 'utf8'));
      if (!Array.isArray(links)) throw new Error('Expected a hyperlink array');
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn(`${name}: ${error.message}`);
      unread += 1;
      continue;
    }

    day.read += 1;
    let names = [];
    if (source.needsAccessibleTitles) {
      const companion = accessibilityName(name);
      try {
        const tree = JSON.parse(await readFile(new URL(`./${companion}`, archive), 'utf8'));
        names = accessibleNames(tree);
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`${companion}: ${error.message}`);
      }
      if (!names.length) missingAccessibility += 1;
    }
    const leads = leadSelectors[source.id](links, source, names);
    if (!leads.length) continue;
    day.usable += 1;
    const captureArticles = new Set();
    for (const { headline, url, left, top, kicker } of leads) {
      const path = new URL(url).pathname.replace(/\/$/, '');
      const articleKey = path.match(starArticle)?.[0] ?? path;
      if (captureArticles.has(articleKey)) continue;
      captureArticles.add(articleKey);
      if (!stories.has(articleKey)) {
        stories.set(articleKey, {
          outlet: source.id, date, headline, url, capture: archiveDownload + encodeURIComponent(name),
          position: { left: Math.round(left), top: Math.round(top) },
          leadRank: captureArticles.size,
          ...(kicker && { kicker }),
        });
      }
    }
  }

  if (!stories.size) throw new Error(`${source.name}: no lead headlines found. Existing output is unchanged.`);
  console.log(`${source.name}: imported ${stories.size} distinct headlines from ${captures.length - unread} captures (${unread} unavailable).`);
  if (missingAccessibility) console.warn(`${source.name}: ${missingAccessibility} captures had no usable accessibility companion; combined title-and-summary links may be omitted.`);
  return { stories: [...stories.values()], coverage: { through, days: [...days.values()] } };
}

const headlines = [];
const outlets = {};
for (const source of sources) {
  const result = await importSource(source);
  headlines.push(...result.stories);
  outlets[source.id] = result.coverage;
}

function captureTime(story) {
  const filename = decodeURIComponent(story.capture.split('/').at(-1));
  return filename.slice(story.outlet.length + 1);
}

headlines.sort((a, b) => captureTime(a).localeCompare(captureTime(b)));
await writeJson('headlines.json', headlines);
await writeJson('coverage.json', { outlets });
