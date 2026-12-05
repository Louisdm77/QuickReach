// Server-only entry point: session and actor loading, page guards.
export { getActor, getProfile, getSession, type Profile, requirePlatformStaff, requireSession, type Session } from "./session";
export { type AccountRole, assertCanBecome, getAccountRole, getIntendedRole } from "./account-role";
export { updateMyProfile, startMyProfilePhotoUpload, finishMyProfilePhotoUpload, myProfilePhotoUrl } from "./profile";
