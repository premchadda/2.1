# Learner profile media storage

The learner app retrieves fresh avatars and covers from the signed-in profile.
Canonical local URLs (`/assets/avatar/…`) must be proxied to the backend, not
handled as Vite build assets. Valid URLs stay in the API response even when the
API worker does not share the media server's disk. A missing cover shows the
normal cover background rather than an avatar placeholder. The client bumps
the photo URL cache version to bypass older immutable placeholder entries.

Production photo uploads require durable storage. Configure the existing
`STORAGE_PROVIDER=supabase` or `STORAGE_PROVIDER=s3` integration with a durable
bucket and an approved public image origin. Check that its public object URLs
are actually served before rollout. Vercel permits public objects from the
configured Trstprep Supabase project; other approved origins must be added
deliberately. Alternatively, if the backend uses a durable disk shared with
all instances serving its profile media, mount it at the backend uploads
directory and explicitly set `PROFILE_UPLOADS_PERSISTENT=true`.

Configured remote failures never silently replace the photo with a local
ephemeral copy. The previous profile reference and photo remain when
validation, storage, or the database update fails. After a rollout verify
a synthetic learner can upload both photos, reload in a separate browser,
and still see both photos after backend replacement. Prior local-only photos
whose original bytes were lost must be re-uploaded or restored from backup;
a stored URL cannot regenerate the image.
