// Small wrapper around admin.graphql that:
//  - throws readable errors
//  - waits when Shopify's rate-limit "bucket" is getting low
//  - retries when Shopify answers THROTTLED

/** Anything with a .graphql() like the `admin` object from authenticate.admin / unauthenticated.admin. */
export type AdminClient = {
  // Method syntax on purpose: keeps it compatible with the Shopify library's typed graphql().
  graphql(query: string, options?: any): Promise<Response>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Keep at least this many cost points free so dashboard pages stay responsive.
const KEEP_AVAILABLE = 300;

export async function gql<T = any>(
  admin: AdminClient,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let json: any;
    try {
      const res = await admin.graphql(query, { variables });
      json = await res.json();
    } catch (err: any) {
      // The Shopify library throws on GraphQL errors; the body is on err.body.
      const text = `${err?.message ?? err} ${JSON.stringify(err?.body ?? err?.response ?? "")}`;
      if (/THROTTLED/i.test(text) && attempt < maxAttempts) {
        await sleep(2000 * attempt);
        continue;
      }
      throw new Error(`Shopify GraphQL request failed: ${text.slice(0, 1000)}`);
    }

    if (json?.errors?.length) {
      const throttled = json.errors.some((e: any) => e?.extensions?.code === "THROTTLED");
      if (throttled && attempt < maxAttempts) {
        await sleep(2000 * attempt);
        continue;
      }
      throw new Error(`Shopify GraphQL errors: ${JSON.stringify(json.errors).slice(0, 1000)}`);
    }

    // Leaky-bucket rate limit: pause if we are running low.
    const t = json?.extensions?.cost?.throttleStatus;
    if (t && t.currentlyAvailable < KEEP_AVAILABLE && t.restoreRate > 0) {
      const waitMs = ((KEEP_AVAILABLE - t.currentlyAvailable) / t.restoreRate) * 1000;
      await sleep(Math.min(waitMs, 10_000));
    }

    return json.data as T;
  }
  throw new Error("Shopify API stayed throttled after several retries");
}
