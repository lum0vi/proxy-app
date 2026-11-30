"""Real PostgreSQL checks. Uses only a new, randomly named fixture schema."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid
from urllib.parse import parse_qsl, unquote, urlsplit

DATABASE_URL = os.environ.get("DB_CLEANER_TEST_DATABASE_URL")
if not DATABASE_URL:
    print("SKIP: set DB_CLEANER_TEST_DATABASE_URL to a disposable PostgreSQL database")
    sys.exit(77)

BINARY = str(Path(sys.argv[1]).resolve())
SCHEMA = "cleaner_test_" + uuid.uuid4().hex
# PGDATABASE is a database name, not a connection URI. Give psql separate
# libpq environment variables so credentials never appear in its arguments.
connection = urlsplit(DATABASE_URL)
if connection.scheme not in ("postgres", "postgresql") or not connection.hostname or not connection.username or not connection.path[1:]:
    raise AssertionError("Use a PostgreSQL test URI with explicit host, user and database")
ENV = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
ENV.update({"DATABASE_URL": DATABASE_URL, "PGHOST": unquote(connection.hostname),
            "PGPORT": str(connection.port or 5432), "PGUSER": unquote(connection.username),
            "PGPASSWORD": unquote(connection.password or ""), "PGDATABASE": unquote(connection.path[1:]),
            "PGCONNECT_TIMEOUT": "10"})
for key, value in parse_qsl(connection.query, keep_blank_values=True):
    if key not in ("sslmode", "sslrootcert", "sslcert", "sslkey"):
        raise AssertionError("Only SSL options are supported in the integration test URI")
    ENV["PG" + key.upper()] = value


def sql(statement):
    result = subprocess.run(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
                            input=statement, text=True, capture_output=True, env=ENV, timeout=15)
    if result.returncode:
        # psql/libpq errors may contain the connection string or fixture values.
        raise AssertionError("PostgreSQL fixture command failed")
    return result.stdout.strip()


def clean(expression, *flags, code=0, env=None):
    result = subprocess.run([BINARY, *flags, expression], env=env or ENV,
                            text=True, capture_output=True, timeout=15)
    assert result.returncode == code, (result.returncode, code, result.stderr)
    return json.loads(result.stdout) if code == 0 else result


def reset():
    sql(f"TRUNCATE {SCHEMA}.records; INSERT INTO {SCHEMA}.records VALUES "
        "(1, 'old', now() - interval '1 day'), (2, 'current', now() + interval '1 day'), "
        "(3, 'old', now() - interval '2 days')")


checks = 0


def passed(label):
    global checks
    checks += 1
    print("PASS " + label, flush=True)


schema_created = False
try:
    sql(f"CREATE SCHEMA {SCHEMA}")
    schema_created = True
    sql(f"CREATE TABLE {SCHEMA}.records "
        "(id int PRIMARY KEY, note text, expires_at timestamptz)")
    reset()
    result = clean(f"{SCHEMA}.records WHERE expires_at < now()")
    assert result["mode"] == "dry-run" and result["matched_rows"] == 2 and result["deleted_rows"] == 0
    assert sql(f"SELECT count(*) FROM {SCHEMA}.records") == "3"
    passed("preview leaves all rows unchanged")

    result = clean(f"{SCHEMA}.records WHERE expires_at < now()", "--apply", "--expect-rows", "2")
    assert result["deleted_rows"] == 2
    assert sql(f"SELECT id FROM {SCHEMA}.records") == "2"
    assert clean(f"{SCHEMA}.records WHERE false", "--apply", "--expect-rows", "0")["deleted_rows"] == 0
    passed("apply removes only matches, including an empty selection")

    reset()
    clean(f"{SCHEMA}.records WHERE true", "--apply", "--max-rows", "2", code=3)
    clean(f"{SCHEMA}.records WHERE id=1", "--apply", "--expect-rows", "2", code=3)
    assert sql(f"SELECT count(*) FROM {SCHEMA}.records") == "3"
    passed("row limit and expected count abort without deleting")

    clean(f"{SCHEMA}.records WHERE true; DELETE FROM {SCHEMA}.records", "--apply", code=2)
    clean(f"{SCHEMA}.records WHERE true) OR true --", "--apply", code=2)
    assert sql(f"SELECT count(*) FROM {SCHEMA}.records") == "3"
    sql(f"UPDATE {SCHEMA}.records SET note='semi; -- /* )' WHERE id=1")
    assert clean(f"{SCHEMA}.records WHERE note='semi; -- /* )'", "--apply")["deleted_rows"] == 1
    passed("extra statements rejected, SQL string literals supported")

    sql(f"CREATE TABLE {SCHEMA}.parents(id int PRIMARY KEY); "
        f"CREATE TABLE {SCHEMA}.restricted(id int PRIMARY KEY, parent_id int REFERENCES {SCHEMA}.parents(id)); "
        f"INSERT INTO {SCHEMA}.parents VALUES (1),(2); INSERT INTO {SCHEMA}.restricted VALUES (1,2)")
    failure = clean(f"{SCHEMA}.parents WHERE true", "--apply", "--allow-related", code=4)
    assert "23503" in failure.stderr and sql(f"SELECT count(*) FROM {SCHEMA}.parents") == "2"
    passed("foreign-key restriction rolls back the entire delete")

    sql(f"CREATE TABLE {SCHEMA}.cparents(id int PRIMARY KEY); "
        f"CREATE TABLE {SCHEMA}.children(id int PRIMARY KEY, parent_id int REFERENCES {SCHEMA}.cparents(id) ON DELETE CASCADE); "
        f"INSERT INTO {SCHEMA}.cparents VALUES (1),(2); INSERT INTO {SCHEMA}.children VALUES (1,1),(2,2)")
    preview = clean(f"{SCHEMA}.cparents WHERE id=1")
    assert any(effect["action"] == "CASCADE" for effect in preview["related_actions"])
    clean(f"{SCHEMA}.cparents WHERE id=1", "--apply", code=3)
    assert sql(f"SELECT count(*) FROM {SCHEMA}.children") == "2"
    assert clean(f"{SCHEMA}.cparents WHERE id=1", "--apply", "--allow-related")["deleted_rows"] == 1
    assert sql(f"SELECT parent_id FROM {SCHEMA}.children") == "2"
    passed("cascade requires opt-in and counts only selected parent rows")

    sql(f"CREATE TABLE {SCHEMA}.nullable(id int PRIMARY KEY, parent_id int REFERENCES {SCHEMA}.cparents(id) ON DELETE SET NULL); "
        f"INSERT INTO {SCHEMA}.nullable VALUES (1,2)")
    clean(f"{SCHEMA}.cparents WHERE id=2", "--apply", code=3)
    clean(f"{SCHEMA}.cparents WHERE id=2", "--apply", "--allow-related")
    assert sql(f"SELECT parent_id IS NULL FROM {SCHEMA}.nullable") == "t"
    passed("SET NULL is an explicit related change too")

    reset()
    sql(f"CREATE SEQUENCE {SCHEMA}.calls")
    assert clean(f"{SCHEMA}.records WHERE id=1 AND nextval('{SCHEMA}.calls')=1", "--apply")["deleted_rows"] == 1
    assert sql(f"SELECT last_value FROM {SCHEMA}.calls") == "1"
    passed("predicate evaluated once; delete uses the locked tuple set")

    sql(f"CREATE FUNCTION {SCHEMA}.side_effect() RETURNS boolean LANGUAGE plpgsql AS $$ "
        f"BEGIN DELETE FROM {SCHEMA}.records; RETURN true; END $$")
    failure = clean(f"{SCHEMA}.records WHERE {SCHEMA}.side_effect()", code=4)
    assert "25006" in failure.stderr and sql(f"SELECT count(*) FROM {SCHEMA}.records") == "2"
    passed("read-only preview rejects database writes from a predicate")

    sql(f"CREATE TABLE {SCHEMA}.triggered(id int PRIMARY KEY); CREATE TABLE {SCHEMA}.deleted_log(id int); "
        f"INSERT INTO {SCHEMA}.triggered VALUES (1),(2); "
        f"CREATE FUNCTION {SCHEMA}.log_delete() RETURNS trigger LANGUAGE plpgsql AS $$ "
        f"BEGIN INSERT INTO {SCHEMA}.deleted_log VALUES (OLD.id); RETURN OLD; END $$; "
        f"CREATE TRIGGER log_delete BEFORE DELETE ON {SCHEMA}.triggered FOR EACH ROW EXECUTE FUNCTION {SCHEMA}.log_delete()")
    clean(f"{SCHEMA}.triggered WHERE id=1", "--apply", code=3)
    clean(f"{SCHEMA}.triggered WHERE id=1", "--apply", "--allow-related")
    assert sql(f"SELECT id FROM {SCHEMA}.deleted_log") == "1"
    passed("custom delete triggers require opt-in")

    sql(f"CREATE RULE keep_rows AS ON DELETE TO {SCHEMA}.triggered DO INSTEAD NOTHING")
    clean(f"{SCHEMA}.triggered WHERE id=2", "--apply", code=3)
    clean(f"{SCHEMA}.triggered WHERE id=2", "--apply", "--allow-related", code=4)
    assert sql(f"SELECT id FROM {SCHEMA}.triggered") == "2"
    passed("rules cannot silently change the reported deletion count")

    sql(f"CREATE TABLE {SCHEMA}.deferred_parent(id int PRIMARY KEY); "
        f"CREATE TABLE {SCHEMA}.deferred_child(id int REFERENCES {SCHEMA}.deferred_parent(id) DEFERRABLE INITIALLY DEFERRED); "
        f"INSERT INTO {SCHEMA}.deferred_parent VALUES (1); INSERT INTO {SCHEMA}.deferred_child VALUES (1)")
    clean(f"{SCHEMA}.deferred_parent WHERE true", "--apply", code=4)
    assert sql(f"SELECT count(*) FROM {SCHEMA}.deferred_parent") == "1"
    passed("deferred constraint failure at commit also rolls back")

    sql(f"CREATE VIEW {SCHEMA}.record_view AS SELECT * FROM {SCHEMA}.records; "
        f"CREATE TABLE {SCHEMA}.partitioned(id int) PARTITION BY RANGE (id); "
        f"CREATE TABLE {SCHEMA}.inherited () INHERITS ({SCHEMA}.records)")
    for table in ("record_view", "partitioned", "inherited", "records"):
        clean(f"{SCHEMA}.{table} WHERE true", "--apply", code=2)
    sql(f"DROP TABLE {SCHEMA}.inherited")
    clean("pg_catalog.pg_class WHERE true", "--apply", code=2)
    passed("unsupported relations and system schemas rejected")

    with tempfile.TemporaryDirectory() as directory:
        expression_file = Path(directory) / "expression.sql"
        expression_file.write_text(f"{SCHEMA}.records WHERE id=2\n", encoding="utf-8")
        result = subprocess.run([BINARY, "--expression-file", str(expression_file)],
                                text=True, capture_output=True, env=ENV, timeout=15)
        assert result.returncode == 0 and json.loads(result.stdout)["matched_rows"] == 1
    passed("expression files work without shell expansion")

    secret = "SECRET_VALUE_NOT_FOR_OUTPUT"
    failure = clean(f"{SCHEMA}.records WHERE id='{secret}'", code=4)
    assert secret not in failure.stdout + failure.stderr
    bad_env = {**ENV, "DATABASE_URL": f"postgresql://u:{secret}@invalid host/db"}
    failure = clean(f"{SCHEMA}.records WHERE true", code=4, env=bad_env)
    assert secret not in failure.stdout + failure.stderr
    passed("SQL and connection errors do not print secrets or predicates")

    holder = subprocess.Popen(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              text=True, env=ENV)
    try:
        holder.stdin.write(f"BEGIN; LOCK TABLE {SCHEMA}.records IN ACCESS EXCLUSIVE MODE; SELECT 'locked';\n")
        holder.stdin.flush()
        assert holder.stdout.readline().strip() == "locked"
        failure = clean(f"{SCHEMA}.records WHERE true", "--apply", "--timeout-ms", "150", code=4)
        assert "57014" in failure.stderr or "55P03" in failure.stderr
    finally:
        holder.communicate("ROLLBACK;\n", timeout=5)
    assert sql(f"SELECT count(*) FROM {SCHEMA}.records") == "2"
    passed("bounded lock wait leaves existing rows intact")

    print(f"All {checks} PostgreSQL scenarios passed")
finally:
    if schema_created:
        sql(f"DROP SCHEMA {SCHEMA} CASCADE")
