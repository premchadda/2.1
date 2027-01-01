import { publicCatalogVisibility, catalogKind } from "./publicCatalogCounts.js";

export const PUBLIC_PYP_CACHE_NAMESPACE = "res:public:pyp:v2:";

// Admin unpublishes to draft without clearing is_active. Apply the same
// visibility boundary to every public PYP result and its supporting counts.
export const publicPypScope = (alias) => `
  ${publicCatalogVisibility(alias)}
  AND NOT COALESCE(${alias ? alias + "." : ""}is_coming_soon,false)
  AND ${catalogKind(alias)} = 'pyp'
`;
