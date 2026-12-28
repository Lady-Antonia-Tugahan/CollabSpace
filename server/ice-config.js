// TURN credentials are returned only by the authenticated /api/ice endpoint.
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
export const publicIceServers = () => STUN.map(server => ({...server}));

export function callIceConfig(env = process.env) {
  const input = (env.TURN_URLS || env.TURN_URL || '').trim();
  const urls = [...new Set(input.split(/[\s,]+/).map(s=>s.trim()).filter(Boolean))];
  const valid = urls.length <= 12 && urls.every(url =>
    /^turns?:[^\s,]+$/i.test(url));
  const username = (env.TURN_USERNAME || '').trim();
  const credential = (env.TURN_CREDENTIAL || '').trim();
  const configured = valid && urls.length > 0 && !!username && !!credential;
  return {
    iceServers: [
      ...publicIceServers(),
      ...(configured ? [{urls: urls.length === 1 ? urls[0] : urls, username, credential}] : [])
    ],
    turnConfigured: configured,
    turnUrlCount: configured ? urls.length : 0,
    callTransportVersion: 2
  };
}
