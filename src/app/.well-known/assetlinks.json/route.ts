/**
 * Digital Asset Links: proves to Android that the Dehlivar app and this site
 * belong together, so the app opens the site full screen with no browser bar.
 * Without a matching fingerprint the app still works, but shows an address bar.
 *
 * Fingerprints are public (they identify a signing certificate, they are not a
 * secret). Two belong here once the app exists:
 *   1. the upload key's, from PWABuilder's signing-key-info.txt;
 *   2. Google Play's app signing key's, from Play Console > Test and release >
 *      App integrity (Play re-signs the app with its own key).
 */
// The second name is the one first suggested, before the rename: listed in case the
// package was generated with it. It only ever matches an app signed with our key.
const ANDROID_PACKAGES = ["ng.deliverr.app", "ng.quickreach.app"] as const;
const ANDROID_FINGERPRINTS: readonly string[] = [
  // Upload key made by PWABuilder on 1 Oct 2026 (from the owner's assetlinks.json).
  "14:7B:C3:F1:7B:9D:46:0D:90:14:CB:D0:E7:11:C8:11:A7:CD:7C:9A:61:78:E0:BB:05:EE:CD:67:2B:61:92:A4",
];

export function GET() {
  const statements = ANDROID_FINGERPRINTS.length
    ? ANDROID_PACKAGES.map((package_name) => ({
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name, sha256_cert_fingerprints: ANDROID_FINGERPRINTS },
      }))
    : [];
  return Response.json(statements, { headers: { "Cache-Control": "public, max-age=3600" } });
}
