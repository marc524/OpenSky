# Photos from Flickr

The photo card on the Home page can show photos from a Flickr account, **private photos and albums included**.
You choose albums on your phone, or show the whole photostream.

OpenSky asks Flickr for permission to **read** only. It never uploads, changes or deletes anything on Flickr.

## 1. A Flickr key (once, about 2 minutes)
Flickr asks every app to have its own key. It's free for non-commercial use.
1. On a computer or phone, sign in to Flickr and open <https://www.flickr.com/services/apps/create/apply/>.
2. Choose **Apply for a non-commercial key**. App name: *OpenSky*. Description: *a family photo slideshow on our kitchen screen*.
   Tick both boxes and submit.
3. Flickr shows a **Key** (32 letters and digits) and a **Secret** (16). Keep the page open for the next step.

## 2. Sign in from your phone
1. On the screen: Settings → **Set up from your phone**, and scan the code.
2. **Photos** → **Flickr**. Paste the Key and Secret → **Get the Flickr sign-in** → **Sign in with Flickr**.
3. Flickr asks whether OpenSky may read your photos: tap **OK, I'll authorize it**. Flickr shows a code like `123-456-789`.
4. Back on the setup page, type that code → **Finish sign-in**.
5. Choose **All my photos**, or **Chosen albums** and switch on the albums you want. Tap **Save**.

The key and the sign-in are kept in `config/secrets.json → photos.flickr` on the Pi. They never go to the screen or to
the phone: photos are fetched by the Pi and passed on to the screen.

## Good to know
- New photos and albums on Flickr show up within the hour.
- Videos are skipped. Two portrait photos are shown side by side; the date taken is shown when Flickr knows it.
- To stop: switch Photos to another source, or **Sign out of Flickr** on the phone page. To remove OpenSky's access
  on Flickr itself: flickr.com → You → Settings → **Sharing & Extending** → Apps you're using.

## Settings (for editing the files by hand)
```json
"photos": { "enabled": true, "provider": "flickr", "albums": [{ "id": "72157720000000000", "title": "Summer 2025" }], "intervalSeconds": 30 }
```
`albums` empty or missing = the whole photostream. The `title` is only there to make the file readable.

`secrets.json`: `"photos": { "flickr": { "apiKey": "…", "apiSecret": "…", "token": "…", "tokenSecret": "…", "username": "…" } }`.
The token is written by the sign-in; don't type it in by hand.
