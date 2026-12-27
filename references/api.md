# API reference for analysis

Source: [Search Console API](https://developers.google.com/webmaster-tools/v1/api_reference_index), checked on 2026-12-27.

## What the script covers

| API method | Command |
| --- | --- |
| `searchanalytics.query` | `query`, `compare`, `switches`, `briefing` |
| `sites.list`, `sites.get` | `sites` |
| `sitemaps.list` | `sitemaps` |
| `urlInspection.index.inspect` | `inspect` |

Left out on purpose because they write: `sites.add`, `sites.delete`, `sitemaps.submit`, `sitemaps.delete`.

## Dimensions

`query`, `page`, `date`, `hour`, `country`, `device`, `searchAppearance`, `brandedClassification`

- `country`: three-letter code, e.g. `deu`, `aut`, `che`
- `device`: `DESKTOP`, `MOBILE`, `TABLET`
- `hour`: needs `--state hourly_all`
- `searchAppearance`: use it alone to list the available values, then filter by one
- `brandedClassification`: `BRANDED` or `NON_BRANDED`, operator `equals` only, not together with a query filter, since 2026-02-21, only for top-level properties with enough volume. No rows means the site does not qualify

## Filters

`--filter "dimension operator value"`, repeatable, all must match. There is no OR, use a regular expression instead: `"query includingRegex shoes|boots"` (RE2 syntax).

- `contains` and `notContains` ignore case
- `equals` and `notEquals` are case-sensitive for `query` and `page`

## Search types and scope

- `web` (default), `image`, `video`, `news`, `discover`, `googleNews`, `webMultimodal` (Lens, Circle to Search)
- `--scope generativeAi` returns only generative AI features. Works with `web`, `webMultimodal` and `discover`, data since 2026-05-18
- `overall` already includes generative AI features. Do not add both
- No position for `discover`, `googleNews` and `generativeAi`. No `query` dimension for `generativeAi`

## Dates

- All dates are Pacific Time
- `final` lags two to three days. `all` includes fresh values that can still change
- History goes back 16 months. For a year-on-year comparison, set `--before` and `--after` by hand and match weekdays

## Aggregation

By query, impressions count once per property. By page, they count once per URL. Totals with and without `page` therefore differ, and so does the average position.

## Limits

- Search analytics: 1,200 queries per minute per property and per user, plus a load quota. Long periods and grouping by query and page cost the most
- URL inspection: 2,000 per day and 600 per minute per property. Inspect single pages, not whole sites
- The script stops at 100,000 rows per period

## URL inspection

Shows the indexed version, not a live test. Check `coverage`, `google_canonical` against `user_canonical`, `last_crawl`, `robots` and `indexing`. `NEUTRAL` with "URL is unknown to Google" means the URL was never crawled.
