# QuickReach Android app

The Android app is a Trusted Web Activity (TWA): a small Android app that
opens https://quickreach-three.vercel.app full screen in Chrome's engine, with
no address bar. Every change to the website reaches the app at once; the app
itself only needs updating to change its name, icon, web address or package.
Sign-in (including Google), Paystack, maps, location and phone notifications
all work as they do on the website.

It is built with PWABuilder (pwabuilder.com, run by Microsoft), in a browser,
with no developer tools. Android build tools can't be downloaded in the
cloud session, so the package is not built from this repository.

## Fixed choices

- Package name: `ng.quickreach.app` (permanent once on Google Play).
- App name: QuickReach. Start page: /home. Colours and icons come from the
  web app manifest (src/app/manifest.ts).
- Web address: quickreach-three.vercel.app. If the site moves to its own
  domain later, the app must be rebuilt with the new address (same package
  name and signing key) and the link file must be on the new domain too.

## Owner steps

1. Go to https://www.pwabuilder.com, enter https://quickreach-three.vercel.app
   and press Start.
2. Press "Package for stores", then "Android" > "Generate Package".
   Options: Package ID `ng.quickreach.app`, App name `QuickReach`, Launcher
   name `QuickReach`. Signing key: "Create new". Leave the rest.
3. Download the zip. It contains the app for Google Play (.aab), a test app
   (.apk), the signing key (signing.keystore) and its passwords
   (signing-key-info.txt). KEEP THE ZIP SAFE (for example in Google Drive and
   on a USB stick). Every future update must be signed with this key. Never
   send the keystore or its passwords to anyone, including Claude.
4. Send Claude only the SHA-256 fingerprint line from signing-key-info.txt
   (it is public, not a password). Claude adds it to the link file.
5. Try the test app: copy the .apk to an Android phone, open it and allow
   installing. Until step 4 is live it shows a thin address bar at the top.
6. Google Play: create a developer account at https://play.google.com/console
   (one-time US$25, ID check). Create the app, upload the .aab to a closed
   testing track. New personal accounts must run a closed test with at least
   12 testers for 14 days before they can publish to everyone.
7. In Play Console > Test and release > App integrity, copy Google's "App
   signing key certificate" SHA-256 fingerprint and send it to Claude too.
   Google re-signs the app with its own key, so both fingerprints must be in
   the link file, or Play-installed copies show the address bar.

## Engineer notes

- Link file: src/app/.well-known/assetlinks.json/route.ts. Add fingerprints to
  ANDROID_FINGERPRINTS (format `AB:CD:...`, 32 pairs). It returns [] while
  empty, which is valid. Check it after deploying:
  https://quickreach-three.vercel.app/.well-known/assetlinks.json and with
  Google's tester
  https://developers.google.com/digital-asset-links/tools/generator
- The request filter (src/proxy.ts) skips /.well-known so the file is served
  without a sign-in check.
- The manifest has id, scope, portrait orientation and a maskable icon, which
  PWABuilder and Chrome need.
