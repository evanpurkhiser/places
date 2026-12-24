# Query language

The CLI and API share a small, typed language for filtering places.
Combine predicates with `AND`, `OR`, and `NOT`.

## Filters

| Filter     | What it matches                                            |
| ---------- | ---------------------------------------------------------- |
| `tag`      | Exact tag names and `*` wildcard patterns                  |
| `source`   | Discovery source by provider type, ID, URL, or text        |
| `saved`    | Saver, save date, or both                                  |
| `name`     | Place name                                                 |
| `address`  | Place address                                              |
| `notes`    | Place notes                                                |
| `has`      | Presence of `tag`, `source`, `name`, `address`, or `notes` |
| `location` | Geographic area (radius, rectangle, sector)                |
| `open`     | Opening hours                                              |

## Examples

```text
tag[favorite] AND !tag[visited]
tag[laptop-friendly, notes:outlet]
(name[coffee] OR tag[type.bakery]) !has[notes]
location[radius(point(-73.985, 40.726), 1mi)]
location[sector(origin, bearing:90deg, range:2mi)]
open[@now, for:2h]
open["mon 6pm", until:"tue 2am"]
source[instagram]
```

## Tag filters

`tag` matches exact names and `*` wildcards.
`notes:` inside a tag predicate matches that assignment's note,
not the place's general note.

```text
tag[laptop-friendly, notes:outlet]
```

## Source filters

```text
source[instagram]
source[type:instagram]
source[id:"10000000-0000-4000-8000-000000000001"]
source[instagram, text:coffee]
source[url:"https://www.instagram.com/p/POST/"]
source[text:coffee] source[text:cocktails]
!has[source]
```

- **Type** matches a complete value, ignoring case.
- **IDs and URLs** match exactly, including URL case and trailing slashes.
- **`text`** searches source descriptions
  and Instagram captions using substring matching, `*` wildcards,
  or `=` for exact literal matches.
- Separate source predicates can match different attached sources.
- `source[]` and `has[source]` require any attached source;
  `!source[...]` excludes places with a matching source.

## Saver and save date

Use `saved[by:vivian]` to find places Vivian saved, including shared places.
Usernames match exactly and are case-sensitive.

```text
saved[by:evan] tag[favorite]
saved[by:evan] saved[by:vivian]
saved[by:evan] OR saved[by:vivian]
!saved[by:evan]
```

Use `on:` for a date, or put the date first as in `saved[2024]`.
A date alone matches the earliest save.
Calendar dates use UTC.
Comparisons apply to the whole year, month, or day,
so `saved[>2024]` starts on January 1, 2025.
Use `<`, `<=`, `>`, or `>=` with relative cutoffs to count back from the query
time in days (`d`), calendar months (`mo`), or years (`y`).

```text
saved[2024]
saved[2026-02]
saved[on:2026-02-01]
saved[>=2025-06] saved[<2025-09]
saved[>=-3mo] tag[type.cafe]
```

Use `saved[by:evan, on:2025]` to find places Evan saved in 2025.
Use `saved[by:evan] saved[2025]` to find places first saved by anyone in 2025
that Evan also saved, even if he saved them later.
For a personal date range, put `by:` on both bounds.

```text
saved[>=2025-06, by:evan] saved[<2025-09, by:evan]
saved[by:vivian, on:>=-7d]
```

## Location filters

```text
location[radius(point(-73.985, 40.726), 1mi)]
location[rect(topLeft, bottomRight)]
location[sector(origin, towards:destination)]
location[sector(origin, bearing:90deg, range:2mi)]
```

- **`radius(point(longitude, latitude), distance)`** — within a distance.
  Units: `m`, `km`, `ft`, `mi`.
- **`rect(topLeft, bottomRight)`** — within a bounding rectangle.
- **`sector(origin, ...)`** — a wedge; supports `towards`, `bearing`, `range`,
  `spread`, and `buffer`.

Points also accept place names, addresses, or `gmaps:PLACE_ID`.
Names resolve through Google Places Text Search using `google.apiKey`.
`@ref` refers to the `--reference-location` value.

## Open-hours filters

```text
open[@now]
open[@now, for:2h]
open["mon 6pm", until:"tue 2am"]
open["2026-09-21T18:00:00-04:00"]
```

- **Time values:** `@now`, clock times (`6pm`, `22:00`), weekday times
  (`"MON 6pm"`), ISO timestamps.
- **`for:` / `until:`** require continuous opening.
  Duration units are `m` and `h`.
- Clock times mean "today in each place's time zone".
- `!open[@now]` selects known-closed places; missing hours stay unknown.

Hours are pairs of `[inclusive-start, exclusive-end]` minute offsets from Sunday
midnight, between 0 and 10080.
Monday 09:00–12:00 is `[[1980, 2160]]`; 24/7 is `[[0, 10080]]`;
`null` is unknown and `[]` is closed all week.

## Reference

`pnpm places docs filter` prints the server's registered filters, functions,
types, map attributes, and examples.
The parser lives in `@places/common/search`; after editing `grammar.pegjs`, run:

```bash
pnpm --filter @places/common generate:search
```

## Map attributes

Attach attributes directly to a filter
or parenthesized expression without a space.
The map URL stores the complete expression in `q`.
Use `zoom=true` to fit the results once.

```text
tag[type.cafe]{color:red} OR tag[type.restaurant]{color:blue}
id["10000000-0000-4000-8000-000000000001"]{icon:⭐, color:gold, variant:large} OR (tag[type.restaurant] open[@now])
(tag[type.cafe]{icon:☕} OR tag[type.bakery]{icon:🥐}){color:blue}
location[radius(@ref, 1mi)] (tag[type.cafe] OR (tag[type.restaurant] !tag[type.cafe]){opacity:0.3})
```

Places accept `color`, `icon` (one emoji), `variant`
(`normal` by default, `large`, or `focused` for a pointed pin)
and `opacity` (0 through 1).
Each matching branch contributes its attributes to the place style.
Children override group defaults and later siblings win ties per attribute.
Styles apply after negation,
so `!open[9am]{color:red, opacity:0.2}` dims places
that don’t match `open[9am]`.

In the place list, `color` adds a bar below the category icon.
`opacity` dims both the icon and the bar while keeping the text readable.
`icon` and `variant` apply only to map pins.

Use six-digit hex colors such as `#ff9900` or red, orange, gold, yellow, green,
teal, blue, purple, pink, black, white or gray.

### Search areas

The map draws a dashed teal boundary around location filters.
`OR` joins areas, `AND` keeps their intersection,
and `!` marks excluded areas with shorter red dashes.
Diagonal lines mark standalone exclusions and those outside the search area.
Exclusions that cut into the search area leave a clear cutout.

```text
location[radius(@ref, 1mi)] !location[radius(@ref, 500m)]
location[radius(point(121.54,25.041), 1km)]{overlay:blue} OR location[radius(point(121.551,25.041), 1km)]{overlay:orange}
(location[radius(@ref, 1mi)] tag[type.cafe]){overlay:purple, color:gold}
```

Set `overlay` on a location filter or an enclosing group.
A named color or six-digit hex value sets the boundary, fill and hatching.
Use `{overlay:true}` to restore the default color inside a group.
Overlapping fills blend inside the combined boundary.
Only visible location filters contribute to the drawing.
Use `{overlay:false}` to hide a shape while still filtering places.
