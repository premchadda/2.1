// Invoked only from the guarded rollback-only full-schema policy rehearsal.
import assert from "node:assert/strict";

export async function verifyDoubtForum(client, token) {
  const q = (sql, params = []) => client.query(sql, params);
  const one = async (sql, params = []) => (await q(sql, params)).rows[0];
  const role = async (name, id = "", admin = false) => {
    assert.ok(
      ["postgres", "trstprep_app", "anon", "authenticated"].includes(name),
    );
    await q("RESET ROLE");
    await q(
      "SELECT set_config('app.current_user_id',$1,true),set_config('app.is_admin',$2,true)",
      [String(id), String(admin)],
    );
    if (name !== "postgres") await q(`SET LOCAL ROLE ${name}`);
  };
  const rejects = async (sql, params, code) => {
    await q("SAVEPOINT doubt_denied");
    let failure;
    try {
      await q(sql, params);
    } catch (err) {
      failure = err;
    }
    await q("ROLLBACK TO SAVEPOINT doubt_denied");
    await q("RELEASE SAVEPOINT doubt_denied");
    assert.equal(
      failure?.code,
      code,
      `Expected SQLSTATE ${code}; got ${failure?.code || "success"}`,
    );
  };
  await role("postgres");
  const signatures = [
    "public.doubt_lock_reply_parent(integer)",
    "public.doubt_accept_reply(integer,integer)",
    "public.doubt_upvote_reply(integer,integer)",
    "public.doubt_soft_delete(integer)",
    "public.doubt_mark_answered(integer,integer,boolean)",
  ];
  for (const signature of signatures) {
    const acl = await one(
      `SELECT p.prosecdef, p.proconfig,
      has_function_privilege('trstprep_app',p.oid,'EXECUTE') AS app,
      has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
      has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
      has_function_privilege('service_role',p.oid,'EXECUTE') AS service,
      EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
             WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_exec
      FROM pg_proc p WHERE p.oid=$1::regprocedure`,
      [signature],
    );
    assert.equal(acl.prosecdef, true);
    assert.ok(
      acl.proconfig.includes("search_path=pg_catalog, pg_temp"),
      signature,
    );
    assert.ok(acl.proconfig.includes("row_security=off"), signature);
    assert.deepEqual(
      [acl.app, acl.anon, acl.authenticated, acl.service, acl.public_exec],
      [true, false, false, false, false],
      signature,
    );
  }
  const actorAcl = await one(
    "SELECT has_function_privilege('trstprep_app','public.doubt_request_actor()','EXECUTE') AS app",
  );
  assert.equal(actorAcl.app, false);

  const account = async (
    suffix,
    admin = false,
    active = true,
    deleted = false,
  ) =>
    (
      await one(
        `INSERT INTO public.users(name,email,password,role,is_active,is_email_verified,category,is_deleted)
      VALUES($1,$2,'unusable-synthetic-password',$3,$4,true,'UR',$5) RETURNING id`,
        [
          "Synthetic forum user",
          `forum-${token}-${suffix}@example.invalid`,
          admin ? "admin" : "user",
          active,
          deleted,
        ],
      )
    ).id;
  const owner = await account("owner");
  const other = await account("other");
  const admin = await account("admin", true);
  const inactive = await account("inactive", false, false);
  const deleted = await account("deleted", false, true, true);
  const seedDoubt = async (
    user,
    status = "open",
    active = true,
    removed = false,
  ) =>
    (
      await one(
        `INSERT INTO public.doubts(user_id,title,description,status,is_active,is_deleted)
      VALUES($1,'Synthetic doubt','Synthetic body',$2,$3,$4) RETURNING id`,
        [user, status, active, removed],
      )
    ).id;
  const seedReply = async (parent, user, active = true, removed = false) =>
    (
      await one(
        `INSERT INTO public.doubt_replies(doubt_id,user_id,content,is_active,is_deleted)
      VALUES($1,$2,'Synthetic reply',$3,$4) RETURNING id`,
        [parent, user, active, removed],
      )
    ).id;
  const unrelated = await seedDoubt(other);
  const hidden = await seedDoubt(owner, "hidden");
  const retired = await seedDoubt(owner, "open", false);
  const removed = await seedDoubt(owner, "open", true, true);
  const unrelatedReply = await seedReply(unrelated, other);
  const hiddenReply = await seedReply(hidden, other);
  const retiredReply = await seedReply(retired, other);
  const removedReply = await seedReply(removed, other);
  const moderated = await seedDoubt(other);
  const createDoubt =
    "INSERT INTO public.doubts(user_id,title,description,status,is_active,views) VALUES($1,'Synthetic question','Synthetic content','open',true,0) RETURNING id";
  const createReply =
    "INSERT INTO public.doubt_replies(doubt_id,user_id,content,is_active,is_accepted,upvotes) VALUES($1,$2,'Synthetic reply',true,false,0) RETURNING id";
  const accept = "SELECT public.doubt_accept_reply($1,$2) AS data";
  const vote = "SELECT public.doubt_upvote_reply($1,$2) AS data";
  const mark = "SELECT public.doubt_mark_answered($1,$2,$3) AS ok";
  const remove = "SELECT public.doubt_soft_delete($1) AS ok";

  await role("trstprep_app", owner);
  const parent = (await one(createDoubt, [owner])).id;
  await rejects(createDoubt, [other], "42501");
  await rejects(
    "INSERT INTO public.doubts(user_id,title,description,status,views) VALUES($1,'synthetic','synthetic','open',1)",
    [owner],
    "42501",
  );
  await rejects(
    "INSERT INTO public.doubts(user_id,title,description,status) VALUES($1,'synthetic','synthetic','answered')",
    [owner],
    "42501",
  );
  assert.equal(
    (
      await q(
        "UPDATE public.doubts SET title='Synthetic edited' WHERE id=$1 RETURNING id",
        [parent],
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (
      await q(
        "UPDATE public.doubts SET title='Not owned' WHERE id=$1 RETURNING id",
        [unrelated],
      )
    ).rowCount,
    0,
  );
  await rejects(
    "UPDATE public.doubts SET user_id=$2 WHERE id=$1",
    [parent, other],
    "42501",
  );
  await rejects(
    "UPDATE public.doubts SET upvotes=99 WHERE id=$1",
    [parent],
    "42501",
  );
  await rejects(
    "UPDATE public.doubts SET is_active=false WHERE id=$1",
    [parent],
    "42501",
  );
  await rejects("DELETE FROM public.doubts WHERE id=$1", [parent], "42501");

  await role("trstprep_app", other);
  const reply = (await one(createReply, [parent, other])).id;
  // Legacy response flag may not modify another user's parent unless
  // authenticated actor owns this exact active reply.
  assert.equal((await one(mark, [parent, reply, false])).ok, true);
  assert.equal(
    (await one("SELECT status FROM public.doubts WHERE id=$1", [parent]))
      .status,
    "open",
  );
  assert.equal((await one(mark, [parent, reply, true])).ok, true);
  assert.equal(
    (await one("SELECT status FROM public.doubts WHERE id=$1", [parent]))
      .status,
    "answered",
  );
  await rejects(createReply, [parent, owner], "42501");
  await rejects(
    "INSERT INTO public.doubt_replies(doubt_id,user_id,content,is_accepted) VALUES($1,$2,'synthetic',true)",
    [parent, other],
    "42501",
  );
  for (const invalid of [hidden, retired, removed]) {
    await rejects(createReply, [invalid, other], "42501");
  }
  await rejects(
    "UPDATE public.doubt_replies SET content='unauthorized edit' WHERE id=$1",
    [reply],
    "42501",
  );
  await rejects(
    "UPDATE public.doubt_replies SET upvotes=100 WHERE id=$1",
    [reply],
    "42501",
  );
  await rejects(
    "DELETE FROM public.doubt_replies WHERE id=$1",
    [reply],
    "42501",
  );
  await rejects(accept, [parent, reply], "42501");
  await rejects(remove, [parent], "42501");

  await role("trstprep_app", owner);
  const second = (await one(createReply, [parent, owner])).id;
  const accepted = (await one(accept, [parent, reply])).data;
  assert.equal(accepted.is_accepted, true);
  assert.equal(accepted.id, reply);
  assert.equal("user_email" in accepted, false);
  assert.equal("upvoted_by" in accepted, false);
  await rejects(accept, [parent, unrelatedReply], "P0002");
  assert.equal(
    (
      await one("SELECT is_accepted FROM public.doubt_replies WHERE id=$1", [
        reply,
      ])
    ).is_accepted,
    true,
  );
  await rejects(mark, [parent, reply, true], "P0002");
  await rejects(vote, [parent, unrelatedReply], "P0002");
  const firstVote = (await one(vote, [parent, reply])).data;
  assert.equal(firstVote.upvotes, 1);
  assert.equal("upvoted_by" in firstVote, false);
  await rejects(vote, [parent, reply], "23505");

  await role("trstprep_app", other);
  assert.equal((await one(vote, [parent, reply])).data.upvotes, 2);
  await rejects(vote, [parent, reply], "23505");
  // A forged admin GUC without a persisted admin account cannot approve or
  // moderate someone else's question.
  await role("trstprep_app", other, true);
  await rejects(accept, [parent, second], "42501");
  await rejects(remove, [parent], "42501");

  await role("postgres");
  const inactiveReply = await seedReply(parent, other, false);
  const deletedReply = await seedReply(parent, other, true, true);
  const legacy = await seedReply(parent, other);
  const legacyNumeric = await seedReply(parent, other);
  await q(
    "UPDATE public.doubt_replies SET upvotes=1,upvoted_by=$2::jsonb WHERE id=$1",
    [legacy, JSON.stringify([" 00" + owner + " "])],
  );
  await q(
    "UPDATE public.doubt_replies SET upvotes=1,upvoted_by=$2::jsonb WHERE id=$1",
    [legacyNumeric, `[${owner}.0]`],
  );
  await role("trstprep_app", owner);
  for (const id of [inactiveReply, deletedReply]) {
    await rejects(accept, [parent, id], "P0002");
    await rejects(vote, [parent, id], "P0002");
  }
  await rejects(vote, [parent, legacy], "23505");
  await rejects(vote, [parent, legacyNumeric], "23505");
  for (const id of [
    hiddenReply,
    retiredReply,
    removedReply,
    inactiveReply,
    deletedReply,
  ]) {
    assert.equal(
      (await q("SELECT id FROM public.doubt_replies WHERE id=$1", [id]))
        .rowCount,
      0,
    );
  }
  await role("trstprep_app");
  assert.equal(
    (await q("SELECT id FROM public.doubts WHERE id=$1", [parent])).rowCount,
    1,
  );
  assert.equal(
    (await q("SELECT id FROM public.doubt_replies WHERE id=$1", [reply]))
      .rowCount,
    1,
  );
  await rejects(createDoubt, [owner], "42501");
  await rejects(vote, [parent, reply], "42501");
  for (const actor of [inactive, deleted]) {
    await role("trstprep_app", actor);
    await rejects(createDoubt, [actor], "42501");
    await rejects(createReply, [parent, actor], "42501");
    await rejects(vote, [parent, reply], "42501");
  }

  await role("trstprep_app", admin, true);
  assert.equal((await one(accept, [parent, second])).data.is_accepted, true);
  const acceptedIds = (
    await q(
      "SELECT id FROM public.doubt_replies WHERE doubt_id=$1 AND is_accepted IS TRUE ORDER BY id",
      [parent],
    )
  ).rows.map((r) => r.id);
  assert.deepEqual(acceptedIds, [second]);
  await rejects(
    "UPDATE public.doubt_replies SET is_accepted=true WHERE id=$1",
    [reply],
    "42501",
  );
  // Existing admin moderation route's UPDATE ... RETURNING (including
  // soft-delete) still works; admin-only retired-row read is needed here.
  assert.equal(
    (
      await q(
        "UPDATE public.doubts SET status='hidden',updated_at=NOW() WHERE id=$1 RETURNING id",
        [moderated],
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (
      await q(
        "UPDATE public.doubts SET is_active=false,is_deleted=true,deleted_by=$2,deleted_at=NOW(),updated_at=NOW() WHERE id=$1 RETURNING id",
        [moderated, admin],
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (await one("SELECT is_deleted FROM public.doubts WHERE id=$1", [moderated]))
      .is_deleted,
    true,
  );
  await role("trstprep_app", owner);
  assert.equal((await one(remove, [parent])).ok, true);
  await rejects(remove, [parent], "P0002");
  await rejects(createReply, [parent, owner], "42501");
  await rejects(vote, [parent, reply], "P0002");
  assert.equal(
    (await q("SELECT id FROM public.doubts WHERE id=$1", [parent])).rowCount,
    0,
  );
  assert.equal(
    (await q("SELECT id FROM public.doubt_replies WHERE id=$1", [reply]))
      .rowCount,
    0,
  );
  for (const browser of ["anon", "authenticated"]) {
    await role(browser, owner);
    // No new direct browser function access, even with a spoofed GUC.
    await rejects(accept, [parent, reply], "42501");
    await rejects(vote, [parent, reply], "42501");
    await rejects(remove, [parent], "42501");
    await rejects(mark, [parent, reply, true], "42501");
    await rejects(
      "SELECT public.doubt_lock_reply_parent($1)",
      [parent],
      "42501",
    );
  }
  await role("postgres");
  assert.equal(
    (await one("SELECT deleted_by FROM public.doubts WHERE id=$1", [parent]))
      .deleted_by,
    owner,
  );
  assert.equal(
    (await one("SELECT upvotes FROM public.doubt_replies WHERE id=$1", [reply]))
      .upvotes,
    2,
  );
  console.log(
    "Migration 208 actual scoped doubt forum roles, moderation, acceptance, voting, and browser execute ACL passed.",
  );
}
