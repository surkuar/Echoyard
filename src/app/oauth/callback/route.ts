/**
 * Where an OAuth 2.0 sign-in comes back to (#52). The page hands what it was
 * sent to the Echoyard tab that opened it, which checks it is its own.
 *
 * A BroadcastChannel reaches that tab even when the sign-in pages have cut
 * the link to their opener, and only pages of this site can listen.
 */
const PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Signing in</title></head>
<body>
<p>You can close this window.</p>
<script>
new BroadcastChannel("echoyard-oauth").postMessage(location.search);
history.replaceState(null, "", location.pathname);
window.close();
</script>
</body>
</html>
`;

export function GET() {
  return new Response(PAGE, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer",
    },
  });
}
