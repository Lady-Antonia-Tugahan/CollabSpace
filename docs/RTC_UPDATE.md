# CollabSpace — WebRTC Connection Update

This update targets CollabSpace Secure v3.3. It retains the existing login,
workspaces, dashboard, messaging, access controls and file security modules.
It updates the call transport so users behind different networks have more
routes to connect and can recover from a failed peer connection.

## Install

Back up the existing project and any workspace data before deploying. If
you have edited the same source files since v3.3, review the changes before
replacing those files. Extract the update archive directly into the
existing CollabSpace project root so its `server/`, `src/`, `tests/` and
`docs/` files land in the corresponding directories. Do not replace the
entire repository. The archive does not contain live data, authentication
credentials, a private .env file, or dependencies.

From the project root, run:

```bash
npm run check
git add -- server/index.js server/ice-config.js server/room-calls.js src/main.jsx src/useCall.js src/call-peer.js tests/call-peer.test.js tests/room-calls.test.js docs/RTC_UPDATE.md docs/rtc-update-verification.txt
git commit -m "Improve WebRTC connection reliability and TURN fallback"
git push origin main
```

If a named documentation or test file is ignored, force-add only that file
if you wish to include it. Do not force-add your whole project.

## Render configuration

In the existing Render service, add or update `TURN_URLS` with **one line**:

```text
turn:standard.relay.metered.ca:80,turn:standard.relay.metered.ca:80?transport=tcp,turn:standard.relay.metered.ca:443,turns:standard.relay.metered.ca:443?transport=tcp
```

This example uses Metered's standard region for the free plan. Keep
`TURN_USERNAME` and `TURN_CREDENTIAL` set to your valid generated TURN
username and password. If the provider assigns you a different supported
hostname, use the URLs from its ICE servers array. Create fresh credentials
if you have shared them and confirm your plan has not exhausted its relay
quota. Do not put provider credentials in source code or GitHub.

`TURN_URLS` takes precedence over the old single `TURN_URL` variable.
The latter can remain for backward compatibility. Keep all Google OAuth,
email, MFA, MongoDB and storage environment variables unchanged.

Save and deploy the new build. Render's ephemeral filesystem can lose data
on redeployment; back up existing data and preserve the original integrity
and authentication keys before redeploying an instance without durable storage.

## Verify the deployed version

After deployment, both participants must leave any old calls and reload
the application, preferably using a hard refresh. Both need to use the
same updated build.

While signed into the deployed application in Chrome, run this diagnostic
in the developer console. It reports only status and counts, not credentials:

```javascript
fetch('/api/ice')
  .then(r => r.json())
  .then(d => console.log({
    callTransportVersion: d.callTransportVersion,
    turnConfigured: d.turnConfigured,
    turnUrlCount: d.turnUrlCount
  }));
```

Expected result: `callTransportVersion: 2`, `turnConfigured: true`,
`turnUrlCount: 4`.

Test one device on Wi-Fi and another on mobile data or a separate network.
Confirm that both devices can see and hear each other. Test audio-only
and group calls separately. A failed initial connection now triggers
bounded recovery attempts; allow up to about a minute for recovery.

## What changed

- Authenticated ICE configuration is refreshed before making or accepting
  each call. TURN credentials are not present in unauthenticated configuration.
- A comma-separated TURN URL list supports UDP, TCP and TLS transports.
- Early signaling and ICE candidates are retained until the correct
  participants and session description are ready.
- A failed direct attempt can recreate the peer transport over TURN alone.
  Recovery uses up to three uniquely numbered connection attempts.
- Stale signaling from earlier attempts cannot overwrite the active
  transport; only joined participants may request recovery.
- The UI reports reconnection or terminal failure rather than remaining
  indefinitely on an optimistic connecting state.

## Verification

The build and 42 automated test records passed locally. Three new unit
tests verify multi-URL parsing, candidate buffering, and peer recovery
with simulated peer connections. A new integration test verifies
authenticated relay configuration and authorization of recovery signaling.
The existing application, authentication, access-control and group
signaling tests also passed.

See [the execution log](rtc-update-verification.txt).

Real WebRTC media transport through your Metered account across remote
networks was not tested in this environment. The update addresses
connection-handling weaknesses, but cross-network playback must be
verified on the actual deployment. If it still fails, capture the
candidate types and ICE errors from both browsers; do not share passwords,
cookies, session details, full ICE configuration, or raw diagnostic dumps.
