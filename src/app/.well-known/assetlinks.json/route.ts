/**
 * Digital Asset Links: proves to Android that the QuickReach app and this site
 * belong together, so the app opens the site full screen with no browser bar.
 * Without a matching fingerprint the app still works, but shows an address bar.
 *
 * Fingerprints are public (they identify a signing certificate, they are not a
 * secret). Two belong here once the app exists:
 *   1. the upload key's, from PWABuilder's signing-key-info.txt;
 *   2. Google Play's app signing key's, from Play Console > Test and release >
 *      App integrity (Play re-signs the app with its own key).
 */
const ANDROID_PACKAGE = "ng.quickreach.app";
const ANDROID_FINGERPRINTS: readonly string[] = [];

export function GET() {
  const statements = ANDROID_FINGERPRINTS.length
    ? [
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: { namespace: "android_app", package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: ANDROID_FINGERPRINTS },
        },
      ]
    : [];
  return Response.json(statements, { headers: { "Cache-Control": "public, max-age=3600" } });
}
