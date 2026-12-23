import { sha256 } from '../../../packages/core/shared.ts';

/**
 * Authentication adapter for the NOA Sites Worker.
 *
 * Two explicit modes:
 *   sites  (default) — the historical Sites deployment. The owner identity is
 *           asserted by the Sites owner-only gateway via `oai-authenticated-user-id`.
 *   bearer — independent Cloudflare deployment (personal account). The Sites
 *           identity header is NEVER trusted in this mode. A caller must present
 *           `Authorization: Bearer <NOA_AUTH_TOKEN>`; the data owner is the
 *           server-configured `NOA_AUTH_OWNER` (falling back to
 *           `NOA_REPAIR_OWNER`), never a value supplied by the client.
 */
const AUTH_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

export function authMode(env) {
  return env?.NOA_AUTH_MODE === 'bearer' ? 'bearer' : 'sites';
}

export function bearerToken(request) {
  const raw = request.headers.get('authorization');
  if (typeof raw !== 'string') return null;
  const match = /^Bearer[ \t]+([^\s]+)$/i.exec(raw.trim());
  return match ? match[1] : null;
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Resolve the authenticated data owner for this request. */
export async function resolveAuth(request, env) {
  if (authMode(env) === 'bearer') {
    const token = bearerToken(request);
    const expected = typeof env.NOA_AUTH_TOKEN === 'string' && env.NOA_AUTH_TOKEN.length > 0 ? env.NOA_AUTH_TOKEN : '';
    const owner = typeof env.NOA_AUTH_OWNER === 'string' && env.NOA_AUTH_OWNER
      ? env.NOA_AUTH_OWNER
      : (typeof env.NOA_REPAIR_OWNER === 'string' ? env.NOA_REPAIR_OWNER : '');
    // Fail closed when the deployment is missing its secret or owner binding.
    if (!token || !expected || !owner) return { mode: 'bearer', owner: null };
    // Compare fixed-length digests so token length is not observable via timing.
    const valid = constantTimeEqual(sha256(token), sha256(expected));
    return { mode: 'bearer', owner: valid ? owner : null };
  }
  const principal = request.headers.get('oai-authenticated-user-id') || null;
  // The optional fixed data owner is an isolated deployment binding, not an
  // identity supplied by a caller. Fail closed for every other Site principal.
  const bound = env.NOA_DATA_OWNER;
  if (typeof bound === 'string' && bound) {
    const verified = principal && principal === env.NOA_REPAIR_OWNER;
    return { mode: 'sites', owner: verified ? bound : null };
  }
  return { mode: 'sites', owner: principal };
}

export function bearerUnauthorized(body = { error: '需要访问令牌', code: 'unauthorized' }) {
  return Response.json(body, {
    status: 401,
    headers: { ...AUTH_HEADERS, 'www-authenticate': 'Bearer realm="noa", charset="UTF-8"' }
  });
}

export function authGateResponse(gateHtml) {
  return new Response(gateHtml, {
    status: 200,
    headers: {
      ...AUTH_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    }
  });
}
