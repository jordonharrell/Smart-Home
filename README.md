# Hearth

A fast, friendly app for running your smart home as a family. It installs on every phone, tablet and computer in the house, gives each person their own sign-in, and lets you decide who can control what.

Hearth sits on top of [Home Assistant](https://www.home-assistant.io/), which does the hard part of talking to your devices. Hearth is the part your family actually uses.

## What it does

- **Control everything in one place.** Lights (brightness, warmth, color), plugs, thermostats, fans, locks, garage doors, blinds, cameras, TVs and speakers, alarm panels, vacuums and sensors.
- **Live.** A change made by anyone, from any app or a wall switch, shows up on every screen right away.
- **Family accounts with roles.** Admin, Adult, Kid and Guest are built in, and you can edit them or add your own (say, "Babysitter"). For each role you choose which device types it can control, only view, or not see at all, and which rooms it can see. Kids cannot unlock the front door unless you say so, and the server enforces it.
- **Invite links.** Send a link; the person picks their own username and password and lands in the role you chose.
- **Routines.** One tap for "Bedtime" or "Movie night", or run them on a schedule.
- **Activity log.** See who did what and when.
- **Make it yours.** Each person picks light or dark, an accent color, compact tiles, their own favorites, and which sections appear on their home screen. Admins can rename devices, change icons, move devices between rooms, add or hide rooms, and hide clutter.
- **Demo home built in**, so you can try everything and set up your family before connecting a single real device.

## Before you start: how your Google Home devices get in

Google does not offer a way for a web app to control Google Home directly, so Hearth uses Home Assistant as the bridge. Home Assistant connects to each device brand (Philips Hue, Kasa, Nest, Chromecast, Ring and many more) and Hearth shows whatever Home Assistant has.

Two things to know:

1. **Most brands that work with Google Home also work with Home Assistant**, but it is per brand. Check yours at [home-assistant.io/integrations](https://www.home-assistant.io/integrations/).
2. **Your devices stay in Google Home too.** Voice control and the Google Home app keep working exactly as before.

## Set up

You need one always-on device at home to run Home Assistant and Hearth. Pick one path.

### Path A: Home Assistant box (simplest)

Best if you buy a [Home Assistant Green](https://www.home-assistant.io/green/) or run Home Assistant OS on a Raspberry Pi or mini PC.

1. Set up Home Assistant and add your devices under **Settings › Devices & services**. Put devices into areas (rooms) there; Hearth uses them.
2. In Home Assistant go to **Settings › Add-ons** (called **Apps** in newer versions) **› Add-on Store › ⋮ › Repositories** and add this repository's address: `https://github.com/jordonharrell/Smart-Home`. (If the repository is private, Home Assistant cannot read it; make it public, or copy the `hearth` folder into Home Assistant's `/addons` folder as a local add-on.)
3. Install **Hearth**, start it, and open `http://homeassistant.local:8080`.
4. Create your home and admin account, then choose **Connect automatically**.

> This add-on path was written to Home Assistant's add-on format but has not been tested on a real Home Assistant OS box yet. Path B has been tested end to end.

### Path B: Docker (any computer or NAS)

Works alongside any existing Home Assistant.

```bash
git clone https://github.com/jordonharrell/Smart-Home.git
cd Smart-Home
docker compose up -d --build
```

Open `http://<that-computer>:8080`, create your home, then enter:

- **Address**: where you open Home Assistant, for example `http://homeassistant.local:8123`
- **Long-lived access token**: in Home Assistant, click your name (bottom left) › **Security** › **Long-lived access tokens** › **Create token**

### Path C: Just try it

```bash
cd hearth
npm install
npm run build
npm start
```

Open `http://localhost:8080` and choose **Explore the demo home**. Needs Node.js 22.13 or newer.

## Add your family

**Settings › Family › Add.** Either send an invite link, or create the account yourself (handy for kids). Tap a role to change what it can do.

Then on each phone or tablet, open the app and go to **Settings › Install the app** for the two-tap steps to put it on the home screen.

## Using it away from home

Hearth is only reachable on your home network by default, which is the safe choice. To use it elsewhere, install [Tailscale](https://tailscale.com/) (free for personal use) on the computer running Hearth and on each family phone. Tailscale can also give Hearth an `https` address (`tailscale serve`), which Android needs before it offers a full "Install app".

Do not open a port on your router to Hearth directly.

## Settings reference

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8080` | Port the app listens on |
| `DATA_DIR` | `./data` (`/data` in Docker) | Where accounts and settings are stored. Back this folder up. |
| `HA_URL`, `HA_TOKEN` | none | Optional. Pre-fill the Home Assistant connection instead of using the setup screen. |
| `TZ` | system | Time zone for routine schedules in the demo home. When connected, Home Assistant's time zone is used. |

## Good to know

- **Forgot a password?** An admin resets it under Settings › Family. If the only admin is locked out, stop Hearth, delete the data folder, and set up again (your devices are untouched; they live in Home Assistant).
- **Where is my data?** Everything stays on your own device in one small database file. Nothing is sent to a cloud. The Home Assistant token is stored in that file, so keep the data folder private.
- **Cameras** show a picture that refreshes every couple of seconds rather than full-motion video.
- **Routine schedules** run on the server, so they work even when every phone is off.

## For developers

```
hearth/
  server/            Node.js server, no runtime dependencies
    app.js           HTTP API and static files
    hub.js           joins device state, customizations and permissions; live updates
    perms.js         roles and access rules
    domains.js       supported device types and the allowed commands for each
    routines.js      routines and the scheduler
    providers/       Home Assistant connection, and the demo home
  web/               React + TypeScript app (Vite)
  test/              API, permission and Home Assistant protocol tests
```

```bash
cd hearth
npm test             # server tests
npm run dev:server   # API on :8080
npm run dev:web      # web app on :5173 with hot reload
```
