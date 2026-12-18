// Starting point for a brand-new device: the categories in shop order, an empty catalog and an empty "basics".
// No personal list lives in the code (the site is public). Your own list is loaded once from a backup file,
// from the first-run screen or from Settings → Import.

const SEED_CATEGORIES = [
  ['veg', 'ירקות'],
  ['fruit', 'פירות'],
  ['spice', 'תבלינים'],
  ['pantry', 'מזווה'],
  ['hygiene', 'הגיינה'],
  ['cleaning', 'ניקיון'],
  ['bread', 'לחם'],
  ['frozen', 'קפוא'],
  ['dairy', 'חלבי'],
  ['meat', 'בשר'],
];

function buildSeed() {
  return {
    schemaVersion: 1,
    categories: SEED_CATEGORIES.map(([id, name], order) => ({ id, name, order })),
    items: [],
    groups: [{ id: 'basics', kind: 'basics', name: 'בסיסי', ingredients: [] }],
  };
}
