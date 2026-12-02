/** Explicit dispatch allowlist. Actor always comes from auth, never the parsed body. */
const radioActions = new Set(['assign','pause','resume','ack_alert','propose','accept','message','pull','deliver','verify','dispute','detail']);
export function parseRadioAction(body: Record<string,unknown>) {
  if (typeof body.op !== 'string' || !radioActions.has(body.op)) return null;
  const x = Object.fromEntries(Object.entries(body).filter(([key]) => !['action','op','actor'].includes(key)));
  return { a:body.op, x };
}
