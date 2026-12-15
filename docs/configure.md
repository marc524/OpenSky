# Setting up OpenSky

**The easy way: set it up from your phone.** On the screen tap **Settings → Set up from your phone** (the very first
start offers it by itself). Scan the QR code with your phone's camera — or open the address it shows — and type the
6-digit code. You can add calendars (Google, Outlook, iCloud…), lists, photos, pages, web pages, trash day, your team,
then tap **Save** and **Finish**; the screen restarts with your settings. Your phone must be on the same Wi-Fi.
Passwords and links you type there go straight into `secrets.json`; the phone can replace them but never read them back.
The setup page only exists while the code is on the screen (it closes by itself after 30 quiet minutes).

Everything below can also be edited by hand — the phone page writes these same files.

**Day-to-day things are on the screen itself:** tap **Settings** at the bottom left for brightness, evening dimming,
the night-time sleep schedule, volume, restart / update / shut down. Those choices are saved in `config/device.json`.

Everything else is in two files in `~/OpenSky/config/`:

| File | What's in it | Open it with |
|---|---|---|
| `opensky.json` | your **settings**: family name, town, calendars, lists, photos, pages… | `opensky edit` |
| `secrets.json` | **passwords and keys**: private calendar links, iCloud password, Todoist token, Immich key | `opensky secrets` |

`secrets.json` is read only by the Pi itself. It is never sent to the screen or to other devices on your network, so private things belong there and nowhere else.

After changing either file, run **`opensky restart`**. If the screen doesn't come back, run **`opensky check`**. It tells you about a missing comma or quote.

> **The file format (JSON), in 20 seconds:**
> - Text goes in "double quotes".
> - Items in a list are separated by commas, with **no comma after the last one**.
> - `{ }` holds named settings; `[ ]` holds a list.
> - Keys starting with `_` are notes and are ignored.

---

## Family and place
```json
"family":   { "name": "The Smiths" },
"location": { "name": "Boston, MA", "latitude": 42.3601, "longitude": -71.0589 },
"locale":   { "language": "en", "locale": "en-US", "timeFormat": 12, "units": "imperial", "firstDayOfWeek": 0 }
```
- `family.name`: shown at the top left. Its first letter (ignoring "The") is the Home button's badge.
- `location`: used for the weather. The installer fills it in. To find the numbers yourself, search for your town on
  <https://open-meteo.com/en/docs> and copy the latitude and longitude.
- `locale.timeFormat`: `12` (3:00 PM) or `24` (15:00).
- `locale.units`: `"imperial"` (°F) or `"metric"` (°C).
- `locale.firstDayOfWeek`: `0` = Sunday, `1` = Monday (month view).
- `locale.locale`: how dates are written (`"en-US"`, `"en-GB"`…) — on the screen and in date boxes.
- The **time zone** comes from the Pi itself. To change it: `sudo raspi-config nonint do_change_timezone America/Chicago` (use your zone).

## Accent color and size
```json
"look": { "accent": "teal", "scale": "auto" }
```
`scale`: OpenSky is laid out for a 1920×1080 screen and is scaled to fit yours (`"auto"`): a 1280×720 screen shows
the same layout at two-thirds size, a 4K screen at double size. Want it bigger or smaller? Use a number, e.g. `1.2`.

`accent`: the color of buttons, highlights and the active page: any palette color name (see Calendars) or any
color as a code, `"#rrggbb"` (or the short `"#rgb"`), e.g. `"#3b82f6"` or your team's color. Leave it out for the
default peach. Pick it on the screen (Settings → Look: a chip, or type a code under "Or a color code") or on
the phone (Extras: a chip, the color picker, or a code). A very light color gets a warning: the text on buttons is
white.

## Pages
```json
"pages": ["home", "calendar", "lists", "timer"]
```
These are the buttons on the left, in this order. The first one is where the screen returns after a few idle minutes.

| Page | What it is |
|---|---|
| `home` | the week ahead, your lists and a photo |
| `calendar` | month view (two weeks / one week from its toolbar), tap a day or event to see or edit it |
| `lists` | every list side by side, each one scrolls (Home shows the first three) |
| `meals` | the week's meals, a day per box; plan meals with + (needs a meal plan: [Meals](#meals)) |
| `countdowns` | every countdown large, with its photo; add or remove them right there ([Countdowns](#countdowns)) |
| `chores` | a card per person with today's chores, streaks and points (see [Chores](#chores)) |
| `reminders` | a card per person with today's and tomorrow's reminders; today's also show on Home (see [Reminders](#reminders)) |
| `wordgame` | the **Games** page: the daily five-letter word puzzle, NYT's **Connections** and **Strands**, and **Quartiles**, each person with their own boards and stats (see [Games](#games)) |
| `weather` | the full forecast: now, the next 24 hours, plan around it, this week, rain radar and up to 6 other cities ([Weather](#weather)) |
| `surveillance` | the cameras of a Synology NAS (Surveillance Station), live; tap one to see it large (see [cameras.md](cameras.md)) |
| `radar` | the **Flights** page: live aircraft and helicopters around your town on a map, with the nearest in a list (see [Flights](#flights)) |
| `timer` | kitchen timers with a chime |
| `music` | **add-on**: what's playing on the screen's speakers, with play / pause / skip and the volume — see [music.md](music.md) |

You can also add your own **web pages** as pages (next section).

**Fewer buttons: More.** Pages you put in More leave the strip. One **More** button at the bottom opens a pop-up with
them, plus **Settings** and **Sleep** (which move there too). It closes when you pick something, tap outside it, tap ×,
or the screen goes back to Home after being idle. While one of its pages is showing, More is lit up.
Set it in **Settings → Pages** or **phone setup → Pages**: tap **In More** next to a page (Home always stays on the
strip). The change shows after a restart, like the other Pages settings. Behind the scenes:
`"nav": { "more": ["timer", "countdowns"] }`; the pages inside follow the order of `pages`, and nothing in More means
the strip as before, with Sleep and Settings at the bottom. (From [chelming/OpenSky](https://github.com/chelming/OpenSky).)

**Word game:** a new puzzle every day at midnight — by default the same word as the New York Times' daily Wordle
(fetched by the Pi). If NYT can't be reached, OpenSky's own word for the day is used (the page says so) and NYT is
tried again until someone guesses. For OpenSky's own words only: `"wordgame": { "source": "opensky" }`.
A word you know is real but isn't accepted? Add it: `"wordgame": { "extraWords": ["emoji"] }`.

<a id="games"></a>
**Games page** (from chelming/OpenSky, MIT): four daily games under one page, with tabs (the page key is still
`wordgame`). With [People](#people-who-a-calendar-or-list-belongs-to) set up it first asks **Who's playing?** (once, for
all four games) and each person has their own boards and stats. **Switch** (top right) changes person; the idle reset
and opening the page again go back to the question. If a person is picked in the top bar's circles, the page starts as
them and doesn't ask; picking another circle switches to them. Without People there is one shared family board.
- **Connections** and **Strands** are the New York Times' public daily puzzles, fetched by the Pi; the answers stay on
  the Pi until a group or word is found. If NYT can't be reached the page says so and tries again every 10 minutes.
  Connections has **Show a clue** (names a group you haven't solved, never its words). Strands: tap letters side by side
  (diagonals too), tap the last one again to check; three other real words earn a hint.
- **Quartiles** (20 letter tiles; tap one to four in order to spell words, find the five hidden four-tile words) is the
  day's puzzle from the independent site quartileswordgame.com (one request a day; not a feed that site promises, so it
  can break). Hints: the theme, word counts, first letters, show a word, and a crossword clue (cached in
  `quartiles-clues.json`). Drag a tile onto another to swap them; double-tap a tile to lock it in place for shuffles;
  **Shuffle rest** puts found quartiles on top.
- Boards and stats are kept in `wordgame.json`, `connections.json`, `strands.json` and `quartiles.json` next to
  `opensky.json` (all in backups). Renaming a person on the phone moves their boards and stats too.

## Web pages on the screen (Smart Home, cameras…)
Any web page can be a page of its own — a Home Assistant dashboard, a camera, a school portal, a recipe site.
(Cameras on a Synology NAS have their own page: [cameras.md](cameras.md).)
**Easiest:** Settings → Pages → **+ Add a web page** (or the phone page → Web pages): type a name and the address,
pick an icon, optionally lock it with a PIN, then **Restart now**. Edit or remove it the same way. By hand:
```json
"pages": ["home", "calendar", "lists", "smarthome", "timer"],
"embeds": {
  "smarthome": { "title": "Smart Home", "url": "http://homeassistant.local:8123/lovelace/0?kiosk", "zoom": 1 }
}
```
- The key (`smarthome` here) is what you put in `pages`. Lower-case letters, digits and `-`.
- `title` is the sidebar label; `icon` is one of `embed globe smarthome camera play music cart food school briefcase
  heart chart cloud car paw book`; `zoom` (e.g. `0.8`) fits more of a busy page.
- Log in once on the screen (the keyboard appears); the page remembers it like a browser does.
- **Back** and **Reload** buttons sit in the bottom-right corner.
- **Private address or a PIN:** put them in `secrets.json`, not here (opensky.json can be read by devices on your Wi-Fi):
  ```json
  "embeds": { "money": { "url": "http://192.168.1.50:8080/", "pin": "4826" } }
  ```
  With a PIN, the page asks for it **every time** it's opened; leaving the page, the screen going to sleep or the
  auto-return to Home lock it again. Five wrong PINs in a row → a 30-second pause.

## Weather
```json
"weather": { "provider": "open-meteo" }
```
- `"open-meteo"` (default) is free and needs no account or key.
- `"openweathermap"` needs a free API key from <https://openweathermap.org/>, put in `secrets.json → weather.openweathermap.apiKey`.
- `"showLow": true` shows each day's low next to its high on the Home week ("45° 32°"). Default: the high only.
  On the phone: Extras → Forecast on Home.

**The Weather page** (`"weather"` in `pages`; switch it on and move it in Settings → Pages, like any page) always
uses Open-Meteo, whatever the provider: it needs the hourly forecast, rain chances, wind and sunrise.
Top: **Now** and the **next 24 hours** as a graph. Across the middle: **Plan around it**. Bottom: **This week**, the
**rain radar** and **other cities**.
- **Now** (colored like the sky: sunny, cloudy, rain, snow or night): your town, the temperature, "Cloudy and cold", the day in one sentence ("Warming to 39° around noon. Then
  dropping fast after midnight. Bring a warm coat if you're out tonight.") and tips: what to wear for the next 12 hours
  (Warm coat, Jacket, Rain jacket, T-shirt or light layer) and when rain is likely. The words come from
  `lib/client/weather-copy.js` (from [chelming/OpenSky](https://github.com/chelming/OpenSky)), worked out from the next 24 hours.
- **Next 24 hours:** the temperature as a curve with Now, High and Low marked, and when rain is likely.
- **Plan around it:** the rest of today in parts (now to 5 PM, 5 to 9 PM, overnight) and tomorrow: the temperature
  range, whether it warms, cools or holds steady, and what to wear.
- **This week:** today and the next 5 days. Each day's bar sits on the week's scale and runs from blue (cold) to red (hot).
- **Radar:** the last hour of rain and snow from [RainViewer](https://www.rainviewer.com/) over a gray map (Esri), on a
  loop, your town in the middle. Tap it for the full-screen radar: zoom, pause, drag through the hour; **Weather** goes
  back. Both are free and need no key. If they can't be reached, the box says so and the rest of the page still works.
- **Other cities:** Settings → **Weather** → **+ Add a city**: type a name, tap the right place. ▲▼ change the order,
  Remove takes one off (up to 6). The page's **Change** button opens the same place. No restart needed.
  By hand: `"weather": { "cities": ["Portland, OR", "Rome, Italy"] }`. A name may have a US state, a region or a
  country after the comma; the screen shows US cities as "Portland, OR" and others as "Rome, Italy".
- **The page itself** (all optional; shown at the next refresh, no restart):
  ```json
  "weather": { "page": { "hours": 24, "days": 6, "sections": ["now", "hourly", "plan", "daily", "radar", "cities"],
                         "details": ["feelsLike", "wind", "humidity", "rain", "sunrise", "sunset"], "refreshMinutes": 15 } }
  ```
  `hours`: the graph's, 12–24. `days`: This week's, 3–16. `sections`: leave one out and the others in its row share
  the room (`hourly` is the graph, `plan` Plan around it, `daily` This week); a row with none left goes away.
  `details`: the small figures in Now; `"uv"` adds the UV index.

## Header (top bar)
```json
"header": {
  "holidays": "US",
  "occasions": [ { "name": "Anniversary", "month": 6, "day": 14 } ],
  "birthdaysFromCalendar": true,
  "sports": [
    { "league": "nfl", "team": "CHI", "priority": 1 },
    { "league": "mlb", "team": "CHC", "priority": 2 },
    { "league": "mlb", "team": "CHW", "priority": 3 }
  ],
  "sportsMax": 2
}
```
- The top-right pill counts down to the next holiday, occasion or birthday.
  - Holidays follow `calendar.holidays` (your country); `header.holidays: "none"` leaves them out of the pill.
  - `occasions`: your own yearly dates. `month` runs 1–12.
  - `birthdaysFromCalendar`: calendar events with "Birthday" or "Bday" in the title count as birthdays.
- `sports`: on game day, a pill shows each team's game, time and channel, then the live score. One team
  (`{ "league": "nfl", "team": "NE" }`) or a list of teams from any leagues.
  - Leagues: `nfl`, `college-football`, `nba`, `wnba`, `mens-college-basketball`, `mlb`, `nhl`, `mls`, `nwsl`, `epl`.
  - `team` is the short code shown on scoreboards (`CHI`, `CHC`, `CHW`, `BOS`…). An empty `team` shows nothing.
  - `priority`: 1 comes first. On a day when more of your teams play than fit, the best priorities show; teams
    without a priority come after, in their order. A game between two of your teams shows once.
  - `sportsMax`: how many game pills show at once (1–4, default 2).
  - Phone setup → Extras → **Sports teams** edits the same list (league, code, priority; *Add a team*, *Remove*).

## People (who a calendar or list belongs to)
Add the people in your family and say whom each calendar and list is for. Each person shows in the top bar as a circle
with their initial, in their color; tap a circle to show only that person's calendars, lists and chores. People also get
their own [chores](#chores) (the small red number on a circle is how many they still have to do today) and their own
word game board. (People, the circles and per-person calendars, lists and word game come from chelming/OpenSky, MIT.)

**On the phone:** Settings → Set up from your phone → **Your family** → **People** → *Add a person* (a name and a color). Then, in
**Calendars** and **Lists**, tap a calendar or list (or add one) and choose **Who is it for?**.
- A person can have any number of calendars and lists, and a calendar or list can be for several people
  (a Family calendar, birthdays…): tap all of them.
- **Use the person's color:** a calendar that is for exactly one person can take that person's color. Open the calendar
  on the phone, choose who it's for, and turn on *Use <name>'s color*; the calendar then follows their color if you
  change it later. A calendar for several people keeps its own color. By hand: `"colorFromProfile": true` on the
  calendar source.
- A person can have a **photo**: in the add/edit sheet choose "Choose a photo". It is cropped square and shrunk on the
  phone, and the circle shows it instead of the initial.
- Renaming a person updates everything linked to them; removing a person keeps their calendars and lists, they just
  aren't linked to anyone any more.
- Tapping a circle filters the **calendar page, Home and the lists** to that person. One person at a time: tapping
  another circle switches to them, and tapping the picked person again shows everyone. An event on several of a
  person's calendars appears once.
- While someone is picked, a calendar or list that is for nobody is hidden (the Holidays calendar always stays).
  The countdown in the top bar follows the filter too.
- The filter is per screen and resets when the screen reloads.

What the phone page writes (you never need to edit this by hand):
```json
"profiles": [ { "name": "Mom", "color": "pink", "photo": "data:image/jpeg;base64,..." }, { "name": "Zoe", "color": "#3b82f6" } ],
"calendar": { "sources": [ { "name": "Family", "type": "local", "profiles": ["Mom", "Zoe"] } ] },
"lists": { "lists": [ { "name": "Chores", "profiles": ["Zoe"] } ] }
```

## Calendars
OpenSky can show any number of calendars, each with its own color. Some can also be **added to and edited from the screen**.

On Home, **3-Days | 7-Days** in the calendar's header picks the view. **3-Days** (how Home starts) shows today and the
next two days as tall tiles, so busy days show more, and **Later This Week** lists the four days after them. **7-Days**
shows the whole week in smaller tiles and **Next Week**. The arrows move by 3 or 7 days; tapping the last tile moves one
step on. After a restart Home is back on 3-Days.

```json
"calendar": {
  "sources": [
    { "name": "Family", "type": "local", "color": "blue" },
    { "name": "School", "url": "https://example.org/school-events.ics", "color": "teal" },
    { "name": "Mom", "color": "pink" },
    { "name": "Shared", "type": "caldav", "color": "green" }
  ],
  "holidays": "US",
  "colors": {
    "calendars": {},
    "rules": [ { "match": "dentist", "color": "indigo" }, { "match": "soccer", "color": "green" } ]
  }
}
```

| Kind | How | Edit from the screen? |
|---|---|---|
| **On the Pi** | `"type": "local"`. Nothing to set up; events are kept on the Pi. | ✅ |
| **A calendar link** (Google, Outlook, iCloud, school or team calendars…) | `"url": "…"` in opensky.json if it's public, or no url and the link in `secrets.json → calendar.sources.<name>` if it's private | read-only |
| **Google, with editing** | `"type": "google", "calendarId": "primary"` — a one-time Google key + sign-in, guided on the phone: [google-calendar.md](google-calendar.md) | ✅ |
| **iCloud, Fastmail, Nextcloud (CalDAV)** | `"type": "caldav"` and the account in `secrets.json` (below) | ✅ |

- `holidays`: your country's public holidays as a calendar (and in the countdown pill): a two-letter country code —
  `"US"` (Google's US list, with Mother's Day, Halloween…), `"GB"`, `"CA"`, `"DE"`, `"AU"`… (from Nager.Date, about 200 countries).
  `"holidaysRegion": "GB-SCT"` (or `"CA-ON"`, `"DE-BY"`…) adds that region's own days. `"none"` turns it off.
- **Colors:** `pink`, `green`, `blue`, `orange`, `yellow`, `emerald`, `purple`, `red`, `teal`, `indigo`, `tan`, `gray` —
  or any color as a code, `"#8cbfc4"` (or `"#8cf"`; upper or lower case): events get a solid bar in that color on a pale
  background of it. Anything else is ignored (the event gets an automatic color). Each event's color is picked in this order:
  1. a matching `rules` keyword in the title
  2. `colors.calendars` (`{ "Mom": "pink" }`)
  3. the calendar's own `color` in `sources`
  4. otherwise a steady automatic color

### Finding a calendar's link
- **Google Calendar** (on a computer): ⚙ Settings → pick the calendar on the left → *Integrate calendar* → copy **Secret address in iCal format**. It's private, so put it in `secrets.json`.
- **Outlook / Microsoft 365**: Settings → Calendar → *Shared calendars* → *Publish a calendar* → choose "Can view all details" → copy the **ICS** link.
- **iCloud** (read-only link): Calendar app → the calendar's ⓘ → **Public Calendar** → copy the link (`webcal://…` works).
- School, team and sports calendars usually offer an "iCal / ICS / Subscribe" link.

A private link goes in `secrets.json` like this. The name must match opensky.json:
```json
"calendar": { "sources": { "Mom": "https://calendar.google.com/calendar/ical/…/private-…/basic.ics" } }
```

### iCloud / Fastmail / Nextcloud with editing (CalDAV)
In `opensky.json`: `{ "name": "Shared", "type": "caldav", "color": "green" }`. Then in `secrets.json`:
```json
"calendar": { "caldav": {
  "Shared": { "url": "https://caldav.icloud.com/", "username": "you@icloud.com", "password": "abcd-efgh-ijkl-mnop", "calendar": "Family" }
} }
```
- **iCloud needs an app-specific password**, not your Apple ID password. Create one at <https://appleid.apple.com> → *Sign-In and Security* → *App-Specific Passwords*.
- `calendar` is the calendar's name as it appears in the Calendar app.
- **Fastmail**: `"url": "https://caldav.fastmail.com/"` with an app password.
- **Nextcloud**: `"url": "https://your-server/remote.php/dav/"`.
- Repeating events are shown, but are changed in your calendar app rather than on the screen.
- The last copy of each calendar is kept on the Pi, so events still show if the internet is down.

## Lists
```json
"lists": {
  "lists": [
    { "name": "To-Dos", "color": "blue" },
    { "name": "Groceries", "color": "orange" },
    { "name": "Shopping", "provider": "todoist", "project": "Shopping", "color": "green" }
  ],
  "refreshMinutes": 2,
  "columns": 4
}
```
- `color`: a palette name (as for calendars) or a color code like `"#8cbfc4"`.
- **On the Pi** (default, no `provider`): items are kept on the Pi.
- **Todoist** (`"provider": "todoist"`): shows a Todoist project, by default the one with the same name as the list. Use `"project": "…"` for a different name, or `"projectId": "…"`.
  - Add your token to `secrets.json → lists.todoist.token`. Find it in Todoist → Settings → *Integrations* → *Developer* → **API token**.
  - Changes on the screen show in the Todoist app, and the other way round. The screen checks every `refreshMinutes`.
- **Mealie** (`"provider": "mealie", "shoppingList": "Groceries"`): a shopping list in [Mealie](https://mealie.io). Connect
  Mealie in phone setup (Lists → Add a list → Mealie); its address and API token are kept in `secrets.json → mealie`.
- **Home Assistant** (`"provider": "homeassistant", "entity": "todo.shopping_list"`): any Home Assistant to-do list
  (the built-in Shopping List, Local To-do, Google Tasks or others connected to HA). Put your HA address and a
  long-lived access token (HA → your profile → Security) in `secrets.json → homeassistant.url / .token`.
- **Home** shows the lists under the calendar, up to four, each with its item count and a **+** to add. Each list has
  two switches on the phone (Lists → the list):
  - **Show on Home**: the everyday Home, with nobody picked (`"home": false` keeps it off).
  - **Show on their Home**: Home while a person the list is for is picked in the top bar (`"personHome": false` keeps
    it off). Their chores for today come first there (with the Chores page on): tap one to tick it off.
  - Today's [reminders](#reminders) are the first column, far left (with the Reminders page on).

  So a list just for Jackson can stay off the everyday Home and still show when Jackson is picked. Without any list on
  Home, the calendar takes the whole left side.
- The **Lists** page shows them all (`columns` fit across, more scroll sideways). Tap **Add item** to add, tap the circle to check off (with Undo), or tap an item to edit or delete it.

## Meals

The week's meal plan on a **Meals** page, **Dinner tonight** on Home (above the lists), and, if you like, each meal on
the calendar as an all-day entry. Set it up in phone setup → Meals. (From [chelming/OpenSky](https://github.com/chelming/OpenSky).)

- **On this screen** (`"provider": "local"`): no account. Tap **+** on a day of the Meals page to add a meal; tap a meal
  (there or on Home) to change or remove it. Kept in `config/meals.json` (and in backups).
- **Mealie** (`"provider": "mealie"`): the meal plan from [Mealie](https://mealie.io), a recipe app you run yourself.
  Tap a meal for its recipe: picture, times, ingredients and steps, and **Add ingredients to …** a Mealie shopping list.
  Mealie's meals are changed in Mealie. Connect it in phone setup with its address and an API token (Mealie → your
  profile → API Tokens); they're kept in `secrets.json → mealie` and never reach the screen.
- **Both** (`"provider": "both"`): Mealie's plan plus meals added on the screen.

```json
"meals": {
  "provider": "local",
  "types": ["dinner"],
  "home": true,
  "calendar": false,
  "calendarColor": "orange",
  "addToList": { "id": "<Mealie shopping list id>", "name": "Groceries" }
}
```

`types` is any of `breakfast`, `lunch`, `dinner`, `side` (Dinner tonight needs `dinner`). `addToList` is set in phone
setup (Mealie only). The Meals page shows a week back to five weeks ahead.

## Countdowns

Days to go until a trip, a birthday or a big day, with a title and a photo. Home shows the soonest one in a card on the
right (tap it, or *See all*, for the Countdowns page, if it's on); the **Countdowns** page shows them all. A date that has passed
hides after `keepDays`; one marked "every year" counts to its next date instead.

- **From your phone** (Set up from your phone → Countdowns): add, change or remove them; pick a color, a photo (from the
  phone or the photo library), and whether it shows on Home. Saved on Finish.
- **On the screen** (the Countdowns page): **+ Add countdown** (a name, a date, every year or not) and × to remove one.
  This needs no restart: Home and the page change at once.

```json
"countdowns": {
  "keepDays": 0,
  "items": [
    { "id": "cbeach01", "title": "Beach trip", "date": "2027-07-04", "color": "teal", "photo": true },
    { "id": "cgran001", "title": "Grandma's birthday", "date": "1950-03-10", "yearly": true, "home": false }
  ]
}
```

`id` is 4–24 lowercase letters and digits; `color` is a color name from the calendar palette or `#rrggbb`; `keepDays`
is 0–365; at most 24. Photos are kept in `config/countdown-photos/` (named after the id).

## Chores
A **Chores** page with a card per person: today's chores, *2 of 5 done*, their **streak** (days in a row with
everything done) and their **points** (all time, and this week). Tap a chore to tick it off, tap again to undo. The
top bar's circles show how many chores each person still has today. Everything is kept on the Pi (`chores.json` next
to `opensky.json`, part of backups); nothing goes to another service.

**Turning it on:** add your family under [People](#people-who-a-calendar-or-list-belongs-to) first, then on the phone:
**Chores** → *Chores page* on, and set a **Parent PIN** (4–8 digits).

**Adding chores** happens on the screen: Chores → **Manage** → the parent PIN → *+ Add a chore*. A chore has:
- **Who does it:** one or more people. With two or more, **Take turns** gives it to one person each time, in the
  order you tapped them (the small numbers); without it, every one of them does it.
- **How often:** *Every day*; *Some days* (pick the weekdays); *Once a week* (any day that week; the week starts on
  your first day of the week); or *Once* on a date. A one-off that isn't done on its day stays on the list, marked
  *Late*, until it is.
- **Points:** 0–100 (default 1).

In Manage, tap a chore to change or remove it, and **Add or take away** points for a person (a reward, a payout:
take points away when they're spent). Points already earned stay when a chore is changed or removed.

- **Streak:** a day counts when everything that person had that day was done (every-day, some-days and one-off chores;
  weekly chores don't count, they have the whole week). Days with nothing for them are skipped; today only breaks the
  streak once it's over.
- **The parent PIN** is checked on the Pi and never sent to the screen. Ticking chores off needs no PIN. After 5 wrong
  tries the pad waits 30 seconds. Manage locks again on *Done*, when you leave the page and when the screen goes idle.
  Without a PIN anyone can manage (the page says so).
- Renaming a person on the phone (People → the person → Name, then Save) moves their chores, ticks and points to the
  new name. Removing a person keeps their chores; give them to someone else in Manage.

## Reminders
What each person has to remember on which days, mostly for school: *Bring your trumpet* on Mondays and Wednesdays,
*Library day* on Thursdays. The **Reminders** page has a card per person with today's reminders and tomorrow's (to pack
the night before). **Home** shows today's as the first column of the Lists card, far left: everyone's, each with whose
it is, or only the picked person's when a circle in the top bar is picked. No reminders today → no column. There's
nothing to tick off and no points. Kept on the Pi (`reminders.json` next to `opensky.json`, part of backups).

**Turning it on:** add your family under [People](#people-who-a-calendar-or-list-belongs-to) first, then on the phone:
**Reminders** → *Reminders page* on.

**Adding reminders** happens on the screen: Reminders → **Manage** → the parent PIN (the [Chores](#chores) one, set on
the phone under Chores; without one anyone can manage) → *+ Add a reminder*. A reminder has:
- **Who it's for:** one or more people (*Library day* for two kids is one reminder).
- **How often:** the same choices as chores: *Every day*; *Some days* (pick the weekdays); *All week*; or *Once* on a
  date (only that day).

Tap a reminder in Manage to change or remove it. Renaming a person on the phone moves their reminders to the new name.

## Verse of the day
A **Verse of the day** card at the top right of Home, above Dinner tonight: BibleGateway's verse of the day, in the Bible version you
pick. Switch it on in Settings → **Home & games** → *Verse of the day on Home*, and choose the **Bible version** there
(NIV, ESV, KJV, NKJV, NLT, CSB, NASB, NRSVUE or The Message). In `opensky.json`:

```json
"verse": { "home": true, "version": "NIV" }
```

The verse is fetched once a day (if BibleGateway can't be reached, the last verse stays and it tries again after 15
minutes). Only the verse's plain text is shown. (After [MMM-DailyBibleVerse](https://github.com/arthurgarzajr/MMM-DailyBibleVerse), MIT.)

## Flights
The **Flights** page (`"radar"` in `pages`; switch it on and move it in Settings → Pages) shows the aircraft and
helicopters around home, live: a map centered on your town (the weather's, phone setup → Your family → Town) and, on the
right, the nearest ones with their altitude, speed and distance. Tap an aircraft for its card (registration, model,
owner/operator when listed); tap the map to close it. *All aircraft* switches to helicopters only.

```json
"radar": { "rangeMiles": 25 }
```

`rangeMiles` is how far out it looks (1–250, default 25). Positions come from [adsb.fi](https://adsb.fi/) (free for
personal use, no account or antenna) every 2 seconds, but only while the page is showing and the screen is awake; the
map is OpenStreetMap's. (From [MMM-LiveRadar](https://github.com/Dresch360/MMM-LiveRadar), MIT.)

### Tracking a flight
**Track specific flight** (above the map, on the right) opens a panel over the aircraft list. Type the flight number
(`AA100`, `UA 1234`; two-letter airline codes are turned into FlightAware's three-letter ones), pick Today or Tomorrow,
add who is flying if you like, and tap **Track**. Up to 3 flights at once. Each gets a card: its status in big words
("Departing 35 min late", "In the air, lands 4:40 PM", "Arrived, at gate H12"), the departure and arrival times (the
scheduled one crossed out when it changed), terminals, gates, the bags' carousel, and a line with the plane on it.
Times are each airport's own, with its zone when it isn't yours. Flights can also be added on the phone (phone setup →
**Flights**, any day; checks start 2 days before, since FlightAware doesn't know flights further ahead).

On its travel day a flight also shows as a pill in the top bar ("Mom · lands 4:40 PM (15 min late)") until 2 hours after
landing; tap it for the Flights page. When the plane comes within the map's range it is drawn in yellow with its name and
listed first. A flight is dropped 3 hours after it reaches the gate.

It needs your own [FlightAware AeroAPI](https://flightaware.com/commercial/aeroapi/) key (Personal plan: no monthly
fee, $0.005 a check, the first $5 a month free). Paste it on the phone: phone setup → **Flights** → FlightAware API key
(kept in `secrets.json → flightaware.apiKey`, never sent to the screen). The Pi checks each flight itself, more often as
it gets closer: hourly until 6 hours before departure, every 15 minutes until the last hour, then every 5; every 10
minutes in the air (5 in the last half hour); not at all once it's at the gate. A trip takes about 50 checks (25¢).

```json
"flights": { "monthlyLimit": 4 }
```

`monthlyLimit` (dollars, default 4) stops the checks for the rest of the month once they would cost more, so you stay
inside the free $5. The panel shows this month's checks. Tracked flights are kept in `flights.json` next to
`opensky.json` (part of backups).

## Night Sky
The **Night Sky** page shows the sky over your town right now: stars, constellations, planets, the Moon and the Milky
Way, turning slowly (a full turn in 30 minutes). Drag it to look around. It needs your town (phone setup → Your family →
Town) and nothing else: the sky is worked out on the screen, nothing is fetched. Switch it on in Settings → Pages or on
the phone under Pages. It only runs while the page is showing.

A card in the top right corner gives the next **sunrise**, **sunset**, **moonrise** and **moonset** ("tomorrow" once
today's has passed; once a month the Moon has no rise or set on a day, and it says None) and the **Moon's phase**, with a
small picture and how much of it is lit. Under each pair, **Daylight** is how long the Sun is up that day (today's, or
tomorrow's after sunset) and **Moonlight** how long the Moon is above the horizon (now, if it's up, or next time). These are worked out on the screen too (with
[SunCalc](https://github.com/mourner/suncalc), BSD-2-Clause).

To stop the turning:

```json
"planetarium": { "rotate": false }
```

(From [MMM-Planetarium](https://github.com/MMRIZE/MMM-Planetarium) by MMRIZE, MIT, which draws with Stuart Lowe's
[VirtualSky](https://github.com/slowe/VirtualSky).)

## Photos
```json
"photos": { "enabled": true, "provider": "folder", "folder": "~/Pictures", "usb": true, "intervalSeconds": 30 }
```
- `folder`: pictures in this folder and its sub-folders, shuffled. **Add and delete them from your phone:** Set up from your phone →
  **Photos** → *Add photos from this phone* (pick one or many; JPEG, PNG or WebP, up to 40 MB each). Tap a thumbnail to delete that
  photo from the Pi. The list shows the folder as last saved. Or copy files over the network, or with a USB stick and the file manager.
- `usb`: also show photos from a plugged-in USB stick. Put them in a folder named **`OpenSky`** on the stick; the rest of the stick is ignored.
- Two portrait photos are shown side by side. The date a photo was taken is shown when the photo has it.
- **Immich** (your own photo server): `"provider": "immich", "url": "http://192.168.1.20:2283"`. Put an API key in
  `secrets.json → photos.immich.apiKey`; create it in Immich under Account Settings → *API Keys*.
- **Flickr** (private photos too): `"provider": "flickr", "albums": [{ "id": "72157…", "title": "Summer" }]`, or no `albums`
  for the whole photostream. Sign in from your phone: Set up from your phone → **Photos** → *Flickr* (a free Flickr key, once),
  then pick albums there. The key and sign-in are kept in `secrets.json → photos.flickr`. See [flickr.md](flickr.md).
- `"enabled": false`: no photo card.
- **Screensaver:** after a few minutes without a touch, the same photos fill the whole screen, with the time and date.
  A touch closes it (that touch does nothing else). It waits while a timer is running, and stays off while the screen
  sleeps at night. Change the time on the screen: Settings → Home & games → **Photo screensaver** (applies right away).
  ```json
  "screensaver": { "minutes": 3 }
  ```
  `3` is the default; `0` turns it off. It needs the photo slideshow switched on.

## Trash and recycling day
```json
"pickup": { "trashDay": "monday", "preset": "" }
```
A small trash-can icon appears on pickup days in the week view. It moves a day later after a holiday.
- `trashDay`: `"monday"` … `"friday"`. Leave it `""` for no icons.
- `preset`: a city's full schedule, including yard waste and holidays. Current presets: `"new-bedford-ma"`. Want your city added? Open an issue on GitHub with a link to its schedule, or ask an AI assistant to make one with `lib/pickup-presets/new-bedford-ma.json` as the example.
- **From a calendar:** many cities (and services like ReCollect) publish pickup days as a calendar link.
  `"pickup": { "url": "https://…" }` — or keep it private (it can contain your address): `"url": "secret"` and the
  link in `secrets.json → calendar.sources.Pickup`. Events with "trash/garbage/refuse", "recycling" or
  "yard/leaf/compost" in their names become the icons (they don't show as events). Works together with `trashDay`.
- Your own rules (every-other-week recycling, yard-waste weeks…) can go here too; see the notes at the top of `lib/client/pickup.js`.

## Screen and timers
```json
"sidebar": { "idleReturnMinutes": 5 },
"timer":   { "quickAddMinutes": [5, 10, 15, 30, 45, 60], "chimeVolume": 0.6 }
```
- `idleReturnMinutes`: after this many minutes without a touch, open pop-ups close and the screen returns to the first page. A running timer stays put. `0` turns this off.
- **Sleep** (bottom left) blacks out the screen until the next touch.
- `quickAddMinutes`: the timer's quick buttons. `chimeVolume` runs from 0 to 1.

## On-screen keyboard
```json
"keyboard": { "enabled": true }
```
A keyboard slides up whenever you tap a text box (adding a list item, naming an event). Turn it off with `false`
if you use a real keyboard. Dates and times use pickers instead.

## The Settings panel (on the screen)
The panel has a list of sections down its left side (across the top on a narrow screen) and shows one at a time
(the way chelming/OpenSky does it): **This screen** (brightness, sleep, sound), **Pages**, **Look**, **Home & games**,
**Weather**, **Backups** and **System**. The button at the bottom of the list opens phone setup. The "Some changes show
after a restart" bar stays visible on every section. The Weather page's *Change* button opens Settings on Weather.

| Setting | What it does |
|---|---|
| Brightness | Uses the display's backlight (Pi touch displays), the monitor's own brightness over HDMI (most monitors; the installer sets this up), or — if neither works — dims the picture. The panel says which. |
| Dim in the evening | From the time you pick until the morning, brightness goes down to the level you pick. |
| Sleep turns off by | How the screen goes off: **Automatic** (recommended), **Black screen + dim** (works on every screen), **Turn the signal off** (most monitors), **TV standby (HDMI-CEC**, only offered when a TV answers), **Display backlight off** (Pi displays). **Every screen is different — try them with Test** (back after 10 seconds or at a touch). A monitor that turns itself back on when the signal stops is noticed and switched to Black screen + dim; a screen that doesn't come back after waking is retried, then switched too. If none suits your screen, Black screen + dim always works. (There's deliberately no "monitor power-off over HDMI": on some monitors it switches them fully off, and only their power button brings them back.) |
| Sleep at night | The screen goes dark at "Off at" and comes back at "On at". A touch wakes it; it sleeps again after 3 quiet minutes. A running timer keeps it on. |
| Volume / Test | The Pi's speaker volume; Test plays the timer chime. |
| Pages | Turn pages on/off and change their order (also on the phone). |
| Look | Accent color (a chip or a color code), on every screen. |
| Home & games | Photo slideshow on/off, photo screensaver, trash day; the word game (NYT's word or OpenSky's). |
| Weather | The Weather page's other cities: add, order, remove. |
| Backups | Every night to a USB stick, a network folder or the Pi itself — the list shows what the Pi can reach right now; keep 7–90; passwords included only if you switch it on; **Back up now**. |
| System | Internet, the Pi's address, the OpenSky version (and **Update** when there is one), Reload, Restart OpenSky, Restart Pi, Shut down. The last three ask you to tap twice. |

## Phone setup
```json
"setup": { "port": 8090 }
```
The port the phone page uses while setup is open (only then). Change it if something else on the Pi uses 8090.

## Automatic backups
```json
"backup": { "destination": "/media/pi/MYSTICK", "time": "03:00", "keep": 14, "includeSecrets": false }
```
Easiest from Settings (on the screen) or the phone page → Backup. Backups go to `<destination>/OpenSky-backups/`, one
file per night, the newest `keep` kept. A USB stick that's unplugged is retried every hour. A network folder: mount it
on the Pi (e.g. open it once in the file manager: *Go → Network*) and it appears in the list. Restore a backup from the
phone page → Backup → Restore.

## Updates
```json
"update": { "channel": "releases" }
```
`opensky update` (and Settings → Update) installs the newest **release**. `"main"` follows the newest development
version instead — for testers. Either way, a version that doesn't start is rolled back by itself.

