# 2026 Homepage Headlines

Open [index.html](./index.html) directly in a browser with [styles.css](./styles.css) next to it. The three outlet checkboxes use CSS `:has()` to show or hide tiles in modern browsers. No server, browser JavaScript, or credentials are needed.

## Headline source

This is an index of lead stories on the **online** homepages, not a list of every published article. It uses captures collected by [News Homepages](https://homepages.news) and downloaded from the [Internet Archive](https://archive.org/details/news-homepages) for [CBC News](https://archive.org/details/cbcnews-2026) (red), [Toronto Star](https://archive.org/details/torontostar-2026) (blue), and [National Post](https://archive.org/details/nationalpost-2026) (dark yellow).

The importer uses archived link text and desktop coordinates to identify prominent stories. It selects CBC's featured stories and upper news feed, the Star's lead package, and the Post's main story block rather than its promotional strip. Layout rules account for both newspapers' redesigns and were spot-checked against archived screenshots. CBC News and National Post also use the matching accessibility captures to help separate titles from summaries; combined links are skipped when the title cannot be isolated. These are layout heuristics, not editorial rankings supplied by the outlets or a manual review of every story.

The page shows up to three distinct stories per outlet per local calendar day. It excludes articles in the newspapers’ opinion sections and CBC stories labelled Opinion or First Person. It selects the highest-ranked candidates in their first qualifying captures, breaking ties by capture order. Each article appears at most once per outlet, with the wording and date of that capture, not necessarily its publication date.

[data/headlines.json](./data/headlines.json) preserves all imported candidates, including ones not displayed, with their outlet, capture URL, headline coordinates, position in the importer’s lead list, and CBC kicker when available. [data/coverage.json](./data/coverage.json) records how many files were listed, read, and yielded lead candidates on each day for each outlet. The page reports dates with no usable capture; even a covered day does not record every homepage change.

## Build

Run from the project directory with Node.js 22 or newer to rebuild from the included data:

```sh
node scripts/build.mjs
```

The script writes [index.html](./index.html) and synchronizes [docs/index.html](./docs/index.html) and [docs/styles.css](./docs/styles.css) for GitHub Pages. Edit the root [styles.css](./styles.css) to change the appearance or [scripts/page.html](./scripts/page.html) to change the markup, then rebuild to refresh the published files locally.

To refresh the source data, run the following with Internet access and `curl`. The fetch command reuses complete downloads in [data/archive](./data/archive/); a full year of hyperlink and accessibility captures for the three sources is about 215 MiB. To fetch only selected sources, pass their IDs, for example `node scripts/fetch-archive.mjs cbcnews torontostar`. The import uses all three local caches and replaces the generated headline and coverage data.

```sh
node scripts/fetch-archive.mjs && node scripts/import-archive.mjs
node scripts/build.mjs
```
