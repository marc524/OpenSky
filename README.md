# OpenSky

> **This copy adds**, to [OpenSky](https://github.com/CosmoJM/OpenSky) 1.1.2:
> - **Photos from Flickr** (private albums too): Settings → Set up from your phone → Photos → Flickr. See [docs/flickr.md](docs/flickr.md).
> - **A photo screensaver**: the slideshow full screen after a few quiet minutes (Settings → Photo screensaver).
> - **A More button** in the sidebar: pages you choose, Settings and Sleep in one pop-up (Settings → Pages → In More).
> - **A Weather page**: now, the next 24 hours, plan around it, this week, rain radar and other cities (Settings → Pages; cities in Settings → Weather). See [docs/configure.md](docs/configure.md#weather).
> - **Meal planning**: a Meals page, Dinner tonight on Home and meals on the calendar, planned on the screen or from [Mealie](https://mealie.io) (recipes, ingredients to a shopping list, Mealie shopping lists), from [chelming/OpenSky](https://github.com/chelming/OpenSky). See [docs/configure.md](docs/configure.md#meals).
> - **Countdowns**: days to go until a trip or a birthday, with a photo, on Home and a Countdowns page (from [chelming/OpenSky](https://github.com/chelming/OpenSky)). See [docs/configure.md](docs/configure.md#countdowns).
> - **People and chores**: a circle per person in the top bar (their calendars, lists and word game board; from [chelming/OpenSky](https://github.com/chelming/OpenSky)), and a Chores page: chores per person (every day, some days, weekly, once, taking turns), streaks and points, managed behind a parent PIN. See [docs/configure.md](docs/configure.md#chores).
> - **Verse of the day** on Home, in the Bible version you pick (after [MMM-DailyBibleVerse](https://github.com/arthurgarzajr/MMM-DailyBibleVerse)). See [docs/configure.md](docs/configure.md#verse-of-the-day).
> - **Reminders**: what each person has to remember on which days ("Bring your trumpet" on Mondays), on their own page and in the far-left column on Home. See [docs/configure.md](docs/configure.md#reminders).
> - **A Games page**: the word game, Connections, Strands and Quartiles, each person with their own boards and stats (from [chelming/OpenSky](https://github.com/chelming/OpenSky)). See [docs/configure.md](docs/configure.md#games).
> - **A Cameras page**: the cameras of a Synology NAS (Surveillance Station), live, passed through the Pi so the NAS login stays on it (after [MMM-SynologySurveillance](https://github.com/Tom-Hirschberger/MMM-SynologySurveillance)). See [docs/cameras.md](docs/cameras.md).
> - **A Flights page**: planes and helicopters near home, live on a map (from [MMM-LiveRadar](https://github.com/Dresch360/MMM-LiveRadar)), and the family's own flights tracked with a [FlightAware](https://flightaware.com/commercial/aeroapi/) key: delays, gates and landing time on the page and in the top bar on travel days. See [docs/configure.md](docs/configure.md#flights).
> - **A Night Sky page**: the sky over your town right now, slowly turning (from [MMM-Planetarium](https://github.com/MMRIZE/MMM-Planetarium), drawn with [VirtualSky](https://github.com/slowe/VirtualSky)). See [docs/configure.md](docs/configure.md#night-sky).
<img width="2172" height="724" alt="OpenSky open-window calendar logo" src="https://github.com/user-attachments/assets/02481f6e-e7b1-4418-8ce7-6a9d387bf25a" />

A friendly family wall calendar and home dashboard for a Raspberry Pi touchscreen — the week ahead, shared lists,
timers, photos, weather and smart-home controls on one screen. Built on [MagicMirror²](https://magicmirror.builders/).

> This is a fork of [CosmoJM/OpenSky](https://github.com/CosmoJM/OpenSky) and uses some similar features of [chelming/OpenSky](https://github.com/chelming/OpenSky). I also have gone my own way to suit my family.

> Features and defaults may change to suit us. You don't need to fork it to set it up for yours; fork it if you want to change how it works.

![The Home page: the next three days and later this week, reminders and lists, the verse of the day, dinner tonight, a countdown and a photo](docs/assets/screenshots/home.jpg)

## What you get
- **Home:** the week ahead with everyone's events in their colors, weather, trash-day icons, your lists and a photo.
- **Calendar:** month / two-week / week view; tap to see, add, edit or delete events.
- Works with Google, Outlook, iCloud, Fastmail, Nextcloud or any calendar link — or no account at all.
- **Lists:** to-dos and groceries — kept on the Pi, or in Todoist. Check off with Undo.
- **Timer**, holiday & birthday countdown, 
- **Score Bug** support for multiple team's game day, 
- **Photos** photos from your phone, a folder, a USB stick, Immich or Flickr.
- **Games** word game, Connections, Strands and Quartiles
- **Add-on — Music:** the screen becomes an AirPlay and Spotify speaker, with a Music page

  ([docs/music.md](docs/music.md)): `opensky addon music`.

## Screenshots
Made-up family, demo pictures.

| | |
|---|---|
| **Calendar**<br><img src="docs/assets/screenshots/calendar.jpg" alt="Calendar page"> | **Lists**<br><img src="docs/assets/screenshots/lists.jpg" alt="Lists page"> |
| **Weather**<br><img src="docs/assets/screenshots/weather.jpg" alt="Weather page: now, the next 24 hours, this week, radar and other cities"> | **Reminders**<br><img src="docs/assets/screenshots/reminders.jpg" alt="Reminders page: today's and tomorrow's reminders per person"> |
| **Chores**<br><img src="docs/assets/screenshots/chores.jpg" alt="Chores page with streaks and points"> | **Meals**<br><img src="docs/assets/screenshots/meals.jpg" alt="Meals page: the week's dinners"> |
| **Games**<br><img src="docs/assets/screenshots/games.jpg" alt="Games page showing Connections"> | **Countdowns**<br><img src="docs/assets/screenshots/countdowns.jpg" alt="Countdowns page"> |
| **Cameras**<br><img src="docs/assets/screenshots/cameras.jpg" alt="Cameras page: four live cameras"> | **Flights**<br><img src="docs/assets/screenshots/flights.jpg" alt="Flights page: planes near home on a map and two tracked flights"> |

<details>
<summary><b>Settings on the screen</b></summary>
<p align="center"><img src="docs/assets/screenshots/settings.jpg" alt="Settings: this screen"></p>
</details>

<details>
<summary><b>Setup from your phone</b></summary>
<p align="center"><img src="docs/assets/screenshots/phone-setup-screen.jpg" alt="Pairing card with a QR code and a pairing code" width="720"></p>
<p align="center"><img src="docs/assets/screenshots/phone-setup.jpg" alt="The phone setup page" width="240"></p>
</details>

## Install
On a Raspberry Pi 4/5 with Raspberry Pi OS (64-bit, desktop) and a touchscreen:
```bash
git clone https://github.com/marc524/OpenSky.git ~/OpenSky && cd ~/OpenSky && ./install.sh
```
To update this copy: `cd ~/OpenSky && git pull && ./install.sh --yes && opensky restart`. (Not `opensky update` or
Settings → Update: those switch to the newest OpenSky release, which doesn't have this copy's additions.)
Step by step: [docs/install.md](docs/install.md) · settings: [docs/configure.md](docs/configure.md) ·
Google Calendar with editing: [docs/google-calendar.md](docs/google-calendar.md) ·
help: [docs/troubleshooting.md](docs/troubleshooting.md)

## Docs
- **For people:** [`docs/`](docs/README.md).
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md).
- **For AI assistants:** start with [`AGENTS.md`](AGENTS.md).
