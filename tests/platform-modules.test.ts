import { describe, expect, it } from "vitest"
import { KB_CATEGORIES, KB_STARTER_ARTICLES } from "../server/db/kb-starter-articles.ts"

describe("Knowledge Base starter seed", () => {
  it("provides 12 categories and 30 unique published starter articles", () => {
    expect(KB_CATEGORIES.length).toBe(12)
    expect(KB_STARTER_ARTICLES.length).toBe(30)
    const slugs = new Set(KB_STARTER_ARTICLES.map((a) => a.slug))
    expect(slugs.size).toBe(30)
    const catSlugs = new Set<string>(KB_CATEGORIES.map((c) => c.slug))
    for (const a of KB_STARTER_ARTICLES) {
      expect(catSlugs.has(a.categorySlug)).toBe(true)
      expect(a.contentMd.length).toBeGreaterThan(40)
    }
  })
})
