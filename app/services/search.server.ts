// Case-insensitive text search that works on both databases:
// SQLite (development) already ignores case for English letters; PostgreSQL (production) needs mode: "insensitive".

const IS_POSTGRES = /^postgres(ql)?:/.test(process.env.DATABASE_URL ?? "");

export function containsText(q: string): { contains: string } {
  return (IS_POSTGRES ? { contains: q, mode: "insensitive" } : { contains: q }) as { contains: string };
}
