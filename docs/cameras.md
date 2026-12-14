# Cameras (Synology Surveillance Station)

The **Cameras** page shows the cameras of a Synology NAS running Surveillance Station, live, side by side. Tap a camera
to see it large (the arrows go to the next one); **All cameras** goes back. A camera you add in Surveillance Station
shows up on the page by itself.

## Set it up

1. On the NAS, make a user just for OpenSky (Control Panel → User). Turn off 2-step verification for it.
   Surveillance Station 9.2 and later need it to have the **Manager** role: Surveillance Station → User → that user →
   Edit → Permissions → "Manager of all objects".
2. On your phone: Settings → **Set up from your phone** → **Cameras**. Type the address you open DSM at
   (e.g. `http://192.168.1.20:5000`, or `https://…:5001`), the user name and the password, and tap **Connect**.
   They are checked and kept on the Pi right away (in `secrets.json → cameras`), so the page works without a restart.
3. Switch on **Cameras page** there (or in Settings → Pages). It goes after Weather.

Once connected, the card lists every camera with a switch: turn one off to keep it off the screen
(`opensky.json → cameras.hide`, by name). Cameras turned off in Surveillance Station aren't shown either.

## How it works

- The Pi signs in to the NAS and passes each camera's live picture on to the screen (MJPEG, at
  `/opensky-camera/<id>` on the screen's own address). The browser never sees the NAS's address, the login or its
  session, and the NAS doesn't need to be reachable from the browser, only from the Pi.
- Streams run only while the Cameras page is showing and the screen is awake.
- A camera that can't be reached says so and is tried again every 10 seconds. When the NAS restarts, OpenSky signs in
  again by itself.
- A NAS with https usually has a certificate it made itself; OpenSky accepts it (the NAS is on your own network).
- MJPEG is lighter than the cameras' full-quality video, so the picture is a little softer than in Surveillance Station.

Based on [MMM-SynologySurveillance](https://github.com/Tom-Hirschberger/MMM-SynologySurveillance) by Tom Hirschberger (MIT).
Test: `node tools/test-cameras.js` (a fake NAS).
