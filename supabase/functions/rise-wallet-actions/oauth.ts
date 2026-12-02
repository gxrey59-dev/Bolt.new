type Claims = { [key: string]: unknown };
export type PluginIdentity = { issuer: string; resource: string; clientId: string; subject: string };
const supported = ['wallet:read','wallet:request'];

/** Call only after cryptographic verification of the token against a pinned issuer/JWKS. */
export function walletPluginScopes(claims: Claims, config: PluginIdentity, now = Math.floor(Date.now()/1000)): string[] {
  if (claims.iss!==config.issuer || claims.sub!==config.subject ||
      (claims.aud!==config.resource && !(Array.isArray(claims.aud) && claims.aud.length===1 && claims.aud[0]===config.resource)) ||
      (claims.azp===undefined && claims.client_id===undefined) ||
      (claims.azp!==undefined && claims.azp!==config.clientId) || (claims.client_id!==undefined && claims.client_id!==config.clientId) ||
      typeof claims.exp!=='number' || !Number.isFinite(claims.exp) || claims.exp<=now ||
      (claims.nbf!==undefined&&(typeof claims.nbf!=='number'||!Number.isFinite(claims.nbf)||claims.nbf>now))) return [];
  if (typeof claims.scope!=='string') return [];
  const offered=new Set(claims.scope.split(' '));
  return supported.filter(s=>offered.has(s));
}
