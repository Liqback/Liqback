/**
 * Structured data for search engines: one `<script type="application/ld+json">`. Browsers never run it, so the
 * content security policy's script rules don't apply. Every "<" is written as its JSON escape, so no string in
 * the data can close the tag early.
 */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}
