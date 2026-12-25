// SQL fragments for the persisted Stage2 reference. Identifiers are trusted,
// static aliases from this module's callers, never client input.
export const activeStudyMaterialSql = (alias) => `
  ${alias}.is_active IS NOT FALSE AND ${alias}.is_deleted IS NOT TRUE
  AND (${alias}.subject_id IS NULL OR EXISTS (
    SELECT 1 FROM public.subjects linked_subject
    WHERE linked_subject.id = ${alias}.subject_id
      AND linked_subject.is_active IS NOT FALSE
      AND linked_subject.is_deleted IS NOT TRUE
  ))`;

// The learner's study detail resolves subjects before numeric material IDs;
// use the material's public ID so colliding numeric IDs cannot open a
// different subject. The video detail accepts canonical ID/public ID/slug.
export const validStudyLinkTargetSql = (link) => {
  const material = `EXISTS (
    SELECT 1 FROM public.study_materials sm
    WHERE sm.id = ${link}.study_material_id AND ${activeStudyMaterialSql("sm")}
  )`;
  const note = `(
    SELECT COUNT(*) FROM public.kb_blocks b
    JOIN public.kb_revisions r ON r.id = b.revision_id
    JOIN public.kb_documents d ON d.published_revision_id = r.id AND d.id = r.document_id
    WHERE b.block_uid = ${link}.kb_block_uid
      AND d.status = 'published' AND r.status = 'approved'
  ) = 1`;
  const video = `(
    EXISTS (
      SELECT 1 FROM public.subject_videos sv
      WHERE (sv.id::text = ${link}.video_id OR sv.public_id = ${link}.video_id OR sv.slug = ${link}.video_id)
        AND sv.is_deleted IS NOT TRUE AND sv.is_active IS TRUE
    )
    AND (SELECT COUNT(*) FROM public.subject_videos sv
      WHERE (sv.id::text = ${link}.video_id OR sv.public_id = ${link}.video_id OR sv.slug = ${link}.video_id)
        AND sv.is_deleted IS NOT TRUE) = 1
    OR (
      NOT EXISTS (SELECT 1 FROM public.subject_videos sv
        WHERE (sv.id::text = ${link}.video_id OR sv.public_id = ${link}.video_id OR sv.slug = ${link}.video_id)
          AND sv.is_deleted IS NOT TRUE)
      AND EXISTS (
        SELECT 1 FROM public.study_materials sm
        WHERE (sm.id::text = ${link}.video_id OR sm.public_id = ${link}.video_id)
          AND sm.is_active IS TRUE AND sm.is_deleted IS NOT TRUE
          AND (sm.type = 'video' OR NULLIF(BTRIM(sm.url), '') IS NOT NULL)
      )
    )
  )`;
  return `
    NULLIF(BTRIM(${link}.label), '') IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.questions q WHERE q.id = ${link}.question_id
      AND q.is_active IS TRUE AND q.is_deleted IS NOT TRUE)
    AND CASE ${link}.link_type
      WHEN 'book' THEN ${material}
      WHEN 'pdf_page' THEN ${material}
      WHEN 'note_block' THEN
        (${link}.study_material_id IS NULL OR ${material})
        AND (${link}.kb_block_uid IS NULL OR ${note})
        AND (${link}.study_material_id IS NOT NULL OR ${link}.kb_block_uid IS NOT NULL)
      WHEN 'video' THEN ${video}
      -- external_ref stores a textual citation, not a fetchable URL. Explicit
      -- admin attestation verifies the reference label, not a provider.
      WHEN 'external_ref' THEN true
      ELSE false
    END`;
};
