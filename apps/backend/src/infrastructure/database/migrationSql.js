// PostgreSQL's simple-query protocol implicitly wraps multiple statements sent
// together. Keep CREATE INDEX CONCURRENTLY (and its surrounding SETs) in
// separate calls without splitting strings, comments, or PL/pgSQL bodies.
export function inspectMigrationSql(sql) {
  const statements = [];
  const significant = [];
  let start = 0;
  let visible = "";
  let cursor = 0;
  const push = () => {
    if (visible.trim()) {
      statements.push(sql.slice(start, cursor).trim());
      significant.push(visible.trim());
    }
    start = cursor + 1;
    visible = "";
  };

  while (cursor < sql.length) {
    const char = sql[cursor];
    const next = sql[cursor + 1];
    if (char === "-" && next === "-") {
      const end = sql.indexOf("\n", cursor);
      cursor = end === -1 ? sql.length : end + 1;
      visible += " ";
    } else if (char === "/" && next === "*") {
      cursor += 2;
      let depth = 1;
      while (cursor < sql.length && depth) {
        const pair = sql.slice(cursor, cursor + 2);
        if (pair === "/*") {
          depth++;
          cursor += 2;
        } else if (pair === "*/") {
          depth--;
          cursor += 2;
        } else cursor++;
      }
      visible += " ";
    } else if (char === "'" || char === '"') {
      const prefix = sql[cursor - 1];
      const escapes =
        char === "'" &&
        /[Ee]/.test(prefix ?? "") &&
        !/[\w$]/.test(sql[cursor - 2] ?? "");
      cursor++;
      while (cursor < sql.length) {
        if (escapes && sql[cursor] === "\\") cursor += 2;
        else if (sql[cursor] === char && sql[cursor + 1] === char) cursor += 2;
        else if (sql[cursor++] === char) break;
      }
      visible += " ";
    } else if (char === "$" && !/[\w$]/.test(sql[cursor - 1] ?? "")) {
      const quote = /^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/.exec(
        sql.slice(cursor),
      )?.[0];
      if (!quote) {
        visible += char;
        cursor++;
        continue;
      }
      const end = sql.indexOf(quote, cursor + quote.length);
      cursor = end === -1 ? sql.length : end + quote.length;
      visible += " ";
    } else if (char === ";") {
      push();
      cursor++;
    } else {
      visible += char;
      cursor++;
    }
  }
  push();
  return {
    statements,
    hasTransaction: /^(?:BEGIN|START\s+TRANSACTION)\b/i.test(
      significant[0] ?? "",
    ),
    isConcurrent: significant.some((statement) =>
      /^(?:CREATE\s+(?:UNIQUE\s+)?INDEX|DROP\s+INDEX|REINDEX\s+(?:\([^)]*\)\s*)?(?:INDEX|TABLE|SCHEMA|DATABASE|SYSTEM))\s+CONCURRENTLY\b/i.test(
        statement,
      ),
    ),
  };
}
