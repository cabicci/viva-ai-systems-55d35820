export async function authorizedDeletionJob(request: Request, secret?: string): Promise<boolean> {
  if (!secret || secret.length < 32) return false;
  const provided = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  const hash = async (s: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [actual, expected] = await Promise.all([hash(provided), hash(secret)]);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= actual[i] ^ expected[i];
  return difference === 0;
}
