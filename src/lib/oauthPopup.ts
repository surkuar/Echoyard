/** Browser only: sign in in a pop-up window and get the code back (#52). */
import {
  authorizationUrl,
  codeGrant,
  createPkce,
  OAuthError,
  randomString,
} from "./oauth2";
import type { OAuth2Auth } from "./types";

export const redirectUri = (): string =>
  `${window.location.origin}/oauth/callback`;

/**
 * Open the sign-in page and wait for it to return: the parameters that swap
 * its code for a token. Call it straight from a click, or the pop-up is
 * blocked. Aborting `signal` gives up and closes the window.
 */
export async function signIn(
  config: OAuth2Auth,
  signal: AbortSignal,
): Promise<[string, string][]> {
  const popup = window.open(
    "about:blank",
    "echoyard-oauth",
    "popup,width=520,height=680",
  );
  if (!popup) throw new OAuthError("Allow pop-ups for Echoyard to sign in.");
  const channel = new BroadcastChannel("echoyard-oauth");
  try {
    const { verifier, challenge } = await createPkce();
    const expected = {
      state: randomString(),
      redirectUri: redirectUri(),
      verifier,
    };
    const url = authorizationUrl(
      config,
      expected.redirectUri,
      expected.state,
      challenge,
    );
    const reply = new Promise<[string, string][]>((resolve, reject) => {
      channel.onmessage = (e: MessageEvent<string>) => {
        try {
          const params = codeGrant(e.data, expected);
          if (params) resolve(params);
        } catch (err) {
          reject(err);
        }
      };
      signal.addEventListener("abort", () =>
        reject(new OAuthError("Sign-in was cancelled.")),
      );
    });
    // The page signed into must not reach back into Echoyard.
    popup.opener = null;
    popup.location.href = url;
    return await reply;
  } finally {
    channel.close();
    popup.close();
  }
}
