export function isBalancesRoute(pathname: string): boolean {
  return pathname.replace(/\/+$/, "").split("/").pop() === "balances";
}
