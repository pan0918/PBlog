/** A URL slug from a title: lowercase letters, digits and Chinese characters joined by hyphens. */
export function generateSlug(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9一-龥]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
