import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import {
  ApiError,
  beginPasskeyRegistration,
  beginPasskeySignIn,
  finishPasskeyRegistration,
  finishPasskeySignIn,
} from "./api";

// The two passkey ceremonies, end to end: ask the server for a challenge,
// have the device sign it (Face ID / Touch ID / PIN), hand the answer back.
// @simplewebauthn/browser does the WebAuthn plumbing; this turns the
// browser's errors into something a person can act on.

export const passkeysSupported = () => browserSupportsWebAuthn();

/** Sign in with this admin's passkey; the session cookie is set on success. */
export async function signInWithPasskey(username: string) {
  const optionsJSON = await beginPasskeySignIn(username);
  const credential = await device(() => startAuthentication({ optionsJSON }));
  await finishPasskeySignIn(username, credential);
}

/** Enrol this device for the signed-in admin. */
export async function addPasskey(label: string) {
  const optionsJSON = await beginPasskeyRegistration();
  const credential = await device(() => startRegistration({ optionsJSON }));
  return finishPasskeyRegistration(credential, label);
}

async function device<T>(ceremony: () => Promise<T>): Promise<T> {
  try {
    return await ceremony();
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "NotAllowedError" || name === "AbortError") {
      // Cancelled, timed out, or no matching passkey on this device — the
      // browser deliberately doesn't say which.
      throw new ApiError("Passkey was cancelled or isn't on this device.");
    }
    if (name === "InvalidStateError") {
      throw new ApiError("This device already has a passkey for your account.");
    }
    throw new ApiError("This browser couldn't use a passkey. Try a confirmation code instead.");
  }
}
