/**
 * The launch switch: whether search engines may index the site.
 *
 * Until launch the site keeps a private posture. Every page carries `<meta name="robots" content="noindex, nofollow">`,
 * every response carries `X-Robots-Tag: noindex, nofollow`, and /robots.txt disallows every path. The site still
 * works for anyone who has the link; it just stays out of search results and crawlers.
 *
 * To launch, set this to `true`, commit and redeploy. All three follow from this one constant: the root layout's
 * `robots` metadata, the header in next.config.ts and src/app/robots.ts. Flipped to true on Tue Dec 8, 2026, in
 * train 19, before the hackathon submission (DEV_POLISH_ROUND §8 planned it for after).
 */
export const SEARCH_INDEXING = true;

/** The robots directive while the site is private. */
export const PRIVATE_ROBOTS = "noindex, nofollow";
