export const PUBLIC_PYP_CACHE_NAMESPACE = "res:public:pyp:v2:";

// Admin unpublishes to draft without clearing is_active. Apply the same
// visibility boundary to every public PYP result and its supporting counts.
export const publicPypScope = (alias) => `
  ${alias}.is_active = true
  AND NOT COALESCE(${alias}.is_deleted, false)
  AND (${alias}.status IS NULL OR LOWER(${alias}.status) IN ('published', 'active'))
  AND (${alias}.is_pyq = true OR 'pyp' = ANY(${alias}.tags)
    OR 'previous-year' = ANY(${alias}.tags) OR ${alias}.category = 'PYPs'
    OR ${alias}.type = 'Previous Year Papers')
`;
