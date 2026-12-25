// Disposable PGlite smoke test. Run with PGLITE_MODULE pointing to the
// installed @electric-sql/pglite/dist/index.js; no live DB credentials used.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { PGlite } = await import(
  process.env.PGLITE_MODULE || "@electric-sql/pglite"
);
const db = new PGlite();
try {
  // Minimal fixture of canonical bootstrap grants and ownership policies.
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE trstprep_app;
    CREATE TABLE attempts (id int primary key, user_id int NOT NULL,
      metadata jsonb, score numeric DEFAULT 0, question_results jsonb DEFAULT '[]',
      is_deleted boolean DEFAULT false);
    CREATE TABLE attempt_question_snapshots (id int primary key, attempt_id int
      REFERENCES attempts(id) ON DELETE CASCADE, correct_answer int NOT NULL,
      metadata jsonb);
    CREATE TABLE attempt_answers (id int primary key, attempt_id int
      REFERENCES attempts(id) ON DELETE CASCADE, metadata jsonb);
    ALTER TABLE attempt_answers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE attempts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE attempt_question_snapshots ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE,DELETE ON attempts,attempt_question_snapshots,attempt_answers
      TO anon,authenticated,trstprep_app;
    CREATE FUNCTION current_user_id_setting() RETURNS int LANGUAGE sql STABLE AS
      $$ SELECT NULLIF(current_setting('app.current_user_id', true), '')::int $$;
    CREATE POLICY attempts_self_guc ON attempts FOR ALL TO PUBLIC
      USING (current_user_id_setting() = user_id)
      WITH CHECK (current_user_id_setting() = user_id);
    CREATE POLICY attempts_select_own ON attempts FOR SELECT TO authenticated
      USING (current_user_id_setting() = user_id);
    CREATE POLICY attempts_update_own ON attempts FOR UPDATE TO authenticated
      USING (current_user_id_setting() = user_id);
    CREATE POLICY attempts_insert_own ON attempts FOR INSERT TO authenticated
      WITH CHECK (current_user_id_setting() = user_id);
    CREATE POLICY answer_client_own ON attempt_answers FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM attempts a WHERE a.id=attempt_id
        AND a.user_id=current_user_id_setting()))
      WITH CHECK (EXISTS (SELECT 1 FROM attempts a WHERE a.id=attempt_id
        AND a.user_id=current_user_id_setting()));
    CREATE POLICY attempt_snapshots_api_select_own ON attempt_question_snapshots
      FOR SELECT TO trstprep_app USING (EXISTS (
        SELECT 1 FROM attempts a WHERE a.id = attempt_id AND
          a.user_id = current_user_id_setting()));
    INSERT INTO attempts(id,user_id,metadata) VALUES
      (1,5,'{"adaptiveSession":true}'),
      (2,5,'{"startingDifficulty":"medium","questionHistory":[],"difficultyHistory":[]}'),
      (3,5,'{}'), (4,6,'{"adaptiveSession":true}'), (5,5,NULL);
    INSERT INTO attempt_answers VALUES (1,1,'{}'),(2,3,'{}'),(3,4,'{}');
    INSERT INTO attempt_question_snapshots VALUES
      (1,1,2,'{"adaptiveIssued":true}'),(2,4,1,'{"adaptiveIssued":true}');
  `);
  await db.exec(
    await readFile(
      new URL(
        "../src/infrastructure/database/migrations/203_adaptive_attempt_write_protection.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const role = async (name, user) => {
    await db.exec("RESET ROLE");
    await db.exec(`SET ROLE ${name}; SET app.current_user_id = '${user}'`);
  };
  const updateCount = async (sql) => (await db.query(sql)).affectedRows;
  for (const name of ["authenticated", "anon"]) {
    await role(name, 5);
    const { rows } = await db.query(
      "SELECT id,metadata,question_results FROM attempts ORDER BY id",
    );
    assert.deepEqual(
      rows.map((r) => r.id),
      [1, 2, 3, 5],
    );
    assert.equal(rows[0].metadata.correctAnswer, undefined);
    assert.deepEqual(rows[0].question_results, []);
    assert.equal(
      (await db.query("SELECT * FROM attempt_question_snapshots")).rows.length,
      0,
    );
    assert.equal(
      await updateCount("UPDATE attempts SET score=99 WHERE id IN (1,2,4)"),
      0,
    );
    assert.equal(
      await updateCount("DELETE FROM attempts WHERE id IN (1,2,4)"),
      0,
    );
    assert.equal(
      await updateCount("UPDATE attempts SET score=3 WHERE id IN (3,5)"),
      2,
    );
    await assert.rejects(
      db.query(
        "UPDATE attempts SET metadata='{\"adaptiveSession\":true}' WHERE id=3",
      ),
      /row-level security/,
    );
    await assert.rejects(
      db.query(
        "INSERT INTO attempts (id,user_id,metadata,score,question_results) VALUES (6,5,'{\"adaptiveSession\":true}',0,'[]')",
      ),
      /row-level security/,
    );
    await assert.rejects(
      db.query(
        'INSERT INTO attempts (id,user_id,metadata,score,question_results) VALUES (6,5,\'{"startingDifficulty":"medium","questionHistory":[],"difficultyHistory":[]}\',0,\'[]\')',
      ),
      /row-level security/,
    );
  }
  await role("authenticated", 5);
  assert.equal(
    await updateCount(
      "UPDATE attempt_answers SET metadata='{}' WHERE id IN (1,3)",
    ),
    0,
  );
  assert.equal(
    await updateCount("DELETE FROM attempt_answers WHERE id IN (1,3)"),
    0,
  );
  assert.equal(
    await updateCount("UPDATE attempt_answers SET metadata='{}' WHERE id=2"),
    1,
  );
  await assert.rejects(
    db.query("INSERT INTO attempt_answers VALUES (4,1,'{}')"),
    /row-level security/,
  );
  await db.exec("INSERT INTO attempt_answers VALUES (4,3,'{}')");
  await role("trstprep_app", 5);
  assert.equal(await updateCount("UPDATE attempts SET score=2 WHERE id=1"), 1);
  assert.equal(await updateCount("UPDATE attempts SET score=2 WHERE id=2"), 1);
  assert.equal(await updateCount("UPDATE attempts SET score=2 WHERE id=4"), 0);
  assert.deepEqual(
    (await db.query("SELECT id FROM attempt_question_snapshots")).rows,
    [{ id: 1 }],
  );
  await db.exec(
    "INSERT INTO attempts (id,user_id,metadata,score,question_results) VALUES (6,5,'{\"adaptiveSession\":true}',0,'[]')",
  );
  await db.exec("INSERT INTO attempt_answers VALUES (5,1,'{}')");
  assert.deepEqual(
    (await db.query("SELECT id FROM attempt_answers ORDER BY id")).rows,
    [{ id: 1 }, { id: 5 }],
  );
  await assert.rejects(
    db.query("INSERT INTO attempt_answers VALUES (6,4,'{}')"),
    /row-level security/,
  );
  await assert.rejects(
    db.query("INSERT INTO attempt_answers VALUES (6,3,'{}')"),
    /row-level security/,
  );
  console.log(
    "Adaptive attempt RLS: standard writes preserved; both client roles blocked from adaptive mutation; backend owner writes/read allowed; cross-owner access denied.",
  );
} finally {
  await db.close();
}
