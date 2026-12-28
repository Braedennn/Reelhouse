// Title matching.
//
// A provider and the catalog rarely agree on spelling: "The Matrix" versus
// "The Matrix (1999)", "Spider-Man: No Way Home" versus "Spider-Man No Way
// Home (2021)". Matching is therefore done on a normalised form, with a
// score so the best candidate can be picked when a provider returns several.

/** Lowercase, strip everything that is not a letter or a digit. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** "The Matrix (1999)" → "The Matrix". */
export function stripYear(title: string): string {
  return title.replace(/\s*[([]?(?:19|20)\d{2}[)\]]?\s*$/, '').trim();
}

export function extractYear(title: string): number | undefined {
  const match = title.match(/[([]?((?:19|20)\d{2})[)\]]?/);
  if (!match?.[1]) return undefined;
  const year = Number(match[1]);
  return Number.isFinite(year) ? year : undefined;
}

/**
 * How well a candidate title matches what was asked for.
 *
 * 100 — identical
 *  80 — one contains the other
 *  60 — a word-level overlap
 *  below that — a character-level guess, which is usually noise
 */
export function scoreTitle(query: string, candidate: string): number {
  const needle = normalizeTitle(query);
  const hay = normalizeTitle(candidate);
  if (!needle || !hay) return 0;
  if (hay === needle) return 100;
  if (hay.startsWith(needle) || needle.startsWith(hay)) return 80;
  if (hay.includes(needle) || needle.includes(hay)) return 60;

  let matches = 0;
  for (const character of needle) {
    if (hay.includes(character)) matches += 1;
  }
  return Math.floor((matches / Math.max(needle.length, 1)) * 40);
}

/**
 * The variants a title should be looked up under.
 *
 * "Spider-Man: No Way Home" is filed under its first two words, its first
 * word and the part after the colon — a provider that files it as "No Way
 * Home" still gets found.
 */
export function titleVariants(title: string): string[] {
  const base = stripYear(title);
  const variants = new Set<string>();
  variants.add(title);
  variants.add(base);

  const withoutArticle = base.replace(/^(the|a|an)\s+/i, '');
  variants.add(withoutArticle);

  const afterColon = base.split(':').slice(1).join(':').trim();
  if (afterColon) variants.add(afterColon);

  const words = base.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words[0] && words[1]) variants.add(`${words[0]} ${words[1]}`);
  if (words[0]) variants.add(words[0]);

  const year = extractYear(title);
  if (year) {
    variants.add(`${base} ${year}`);
    variants.add(`${withoutArticle} ${year}`);
  }

  return [...variants].filter(Boolean);
}
