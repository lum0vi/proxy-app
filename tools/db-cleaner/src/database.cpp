#include "cleaner.hpp"

#include <libpq-fe.h>

#include <algorithm>
#include <iostream>
#include <memory>
#include <sstream>
#include <utility>

namespace cleaner {
namespace {

using Result = std::unique_ptr<PGresult, decltype(&PQclear)>;
using Connection = std::unique_ptr<PGconn, decltype(&PQfinish)>;

void ignoreNotice(void*, const char*) {}

std::string jsonString(const std::string& value) {
  std::string result = "\"";
  constexpr char hex[] = "0123456789abcdef";
  for (unsigned char c : value) {
    if (c == '\\' || c == '"') { result += '\\'; result += static_cast<char>(c); }
    else if (c < 32) { result += "\\u00"; result += hex[c >> 4]; result += hex[c & 15]; }
    else result += static_cast<char>(c);
  }
  return result + '"';
}

Result execute(PGconn* connection, const std::string& command,
               const std::vector<std::string>& values = {}) {
  std::vector<const char*> parameters;
  for (const auto& value : values) parameters.push_back(value.c_str());
  Result result(PQexecParams(connection, command.c_str(), static_cast<int>(parameters.size()),
    nullptr, parameters.data(), nullptr, nullptr, 0), PQclear);
  const auto status = result ? PQresultStatus(result.get()) : PGRES_FATAL_ERROR;
  if (status != PGRES_TUPLES_OK && status != PGRES_COMMAND_OK) {
    // PostgreSQL error messages can echo values from the query or connection.
    const char* state = result ? PQresultErrorField(result.get(), PG_DIAG_SQLSTATE) : nullptr;
    const std::string code = state ? state : "unknown";
    std::string message = "PostgreSQL rejected the operation (SQLSTATE " + code + ").";
    if (code == "23503") message += " Referenced rows cannot be removed; preserve the required history.";
    else if (code == "42501") message += " The database role lacks permission.";
    else if (code == "57014" || code == "55P03") message += " Query or lock timeout; try a smaller selection later.";
    else if (code == "40001" || code == "40P01") message += " Concurrent changes; preview again before retrying.";
    else if (code == "42601" || code == "42703" || code == "42883") message += " Check the expression and column/function names.";
    throw Error(4, message);
  }
  return result;
}

class Transaction {
public:
  explicit Transaction(PGconn* connection, bool apply) : connection_(connection) {
    execute(connection_, apply ? "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE"
      : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  }
  ~Transaction() {
    if (!complete_) {
      Result rollback(PQexecParams(connection_, "ROLLBACK", 0, nullptr, nullptr, nullptr, nullptr, 0), PQclear);
    }
  }
  void finish(bool apply) {
    try { execute(connection_, apply ? "COMMIT" : "ROLLBACK"); }
    catch (...) {
      if (apply && PQstatus(connection_) != CONNECTION_OK) {
        throw Error(5, "Connection lost while committing. The result is unknown; inspect the database before retrying.");
      }
      throw;
    }
    complete_ = true;
  }
  Transaction(const Transaction&) = delete;
  Transaction& operator=(const Transaction&) = delete;
private:
  PGconn* connection_;
  bool complete_ = false;
};

std::string relationId(PGconn* connection, const Selection& selection) {
  const auto result = execute(connection, R"(
    SELECT c.oid::text, c.relkind,
      EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid)
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND c.relname=$2
  )", {selection.schema, selection.table});
  if (PQntuples(result.get()) != 1) throw Error(2, "Target table does not exist.");
  if (std::string(PQgetvalue(result.get(), 0, 1)) != "r" || std::string(PQgetvalue(result.get(), 0, 2)) != "f") {
    throw Error(2, "Only ordinary tables without inheritance or partitions are supported.");
  }
  return PQgetvalue(result.get(), 0, 0);
}

struct RelatedAction { std::string relation; std::string action; };

std::vector<RelatedAction> relatedActions(PGconn* connection, const std::string& oid) {
  const auto result = execute(connection, R"(
    SELECT n.nspname || '.' || c.relname AS relation,
      CASE fk.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' ELSE 'SET DEFAULT' END AS action
    FROM pg_catalog.pg_constraint fk JOIN pg_catalog.pg_class c ON c.oid=fk.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE fk.contype='f' AND fk.confrelid=$1::oid AND fk.confdeltype IN ('c','n','d')
    UNION ALL
    SELECT t.tgname::text, 'DELETE TRIGGER' FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid=$1::oid AND NOT t.tgisinternal AND t.tgenabled <> 'D' AND (t.tgtype::int & 8) <> 0
    UNION ALL
    SELECT r.rulename::text, 'DELETE RULE' FROM pg_catalog.pg_rewrite r
      WHERE r.ev_class=$1::oid AND r.ev_type='4' AND r.ev_enabled <> 'D'
    ORDER BY 1,2
  )", {oid});
  std::vector<RelatedAction> actions;
  for (int row = 0; row < PQntuples(result.get()); ++row) {
    actions.push_back({PQgetvalue(result.get(), row, 0), PQgetvalue(result.get(), row, 1)});
  }
  return actions;
}

} // namespace

void runCleanup(const Options& options, const Selection& selection, const std::string& databaseUrl) {
  const char* keys[] = {"dbname", "connect_timeout", "application_name", nullptr};
  const char* values[] = {databaseUrl.c_str(), "10", "ksapi-db-cleaner", nullptr};
  Connection connection(PQconnectdbParams(keys, values, 1), PQfinish);
  if (!connection || PQstatus(connection.get()) != CONNECTION_OK) {
    throw Error(4, "Could not connect to PostgreSQL. Check DATABASE_URL, network access and TLS settings.");
  }
  PQsetNoticeProcessor(connection.get(), ignoreNotice, nullptr);
  Transaction transaction(connection.get(), options.apply);
  execute(connection.get(), "SELECT pg_catalog.set_config('statement_timeout',$1,true)", {std::to_string(options.timeoutMs)});
  execute(connection.get(), "SELECT pg_catalog.set_config('lock_timeout',$1,true)", {std::to_string(std::min<std::uint64_t>(options.timeoutMs, 5000))});
  execute(connection.get(), "SET LOCAL standard_conforming_strings = on");
  execute(connection.get(), "SET LOCAL search_path = pg_catalog");
  const auto oid = relationId(connection.get(), selection);
  if (options.apply) {
    // Normal DML remains possible. DDL that changes FK actions must wait.
    execute(connection.get(), "LOCK TABLE ONLY " + selection.sqlTable() + " IN ROW EXCLUSIVE MODE");
    if (relationId(connection.get(), selection) != oid) throw Error(4, "Table changed while acquiring its lock; retry the preview.");
  }
  const auto actions = relatedActions(connection.get(), oid);
  const auto selected = execute(connection.get(), "SELECT ctid::text FROM ONLY " + selection.sqlTable()
    + " WHERE (" + selection.predicate + ") LIMIT $1::bigint" + (options.apply ? " FOR UPDATE" : ""),
    {std::to_string(options.maxRows + 1)});
  const auto matched = static_cast<std::uint64_t>(PQntuples(selected.get()));
  if (matched > options.maxRows) {
    throw Error(3, "Selection exceeds --max-rows (" + std::to_string(options.maxRows) + "); deletion was not executed.");
  }
  if (options.expectRows && matched != *options.expectRows) {
    throw Error(3, "Expected " + std::to_string(*options.expectRows) + " rows but found " + std::to_string(matched)
      + "; deletion was not executed.");
  }
  if (options.apply && matched && !actions.empty() && !options.allowRelated) {
    throw Error(3, "Table has cascading foreign-key actions or DELETE triggers/rules. Preview related_actions and use --allow-related only if intended.");
  }
  std::uint64_t deleted = 0;
  if (options.apply && matched) {
    std::string tids = "{";
    for (int row = 0; row < PQntuples(selected.get()); ++row) {
      if (row) tids += ',';
      tids += '"';
      tids += PQgetvalue(selected.get(), row, 0);
      tids += '"';
    }
    tids += '}';
    // Delete exactly the locked tuple set. Do not evaluate a volatile WHERE twice.
    const auto result = execute(connection.get(), "DELETE FROM ONLY " + selection.sqlTable() + " WHERE ctid = ANY($1::tid[])", {tids});
    const std::string count = PQcmdTuples(result.get());
    if (count != std::to_string(matched)) {
      throw Error(4, "Row-level policies or triggers changed the delete count; the transaction was rolled back.");
    }
    deleted = matched;
  }
  transaction.finish(options.apply);
  std::cout << "{\"mode\":" << jsonString(options.apply ? "apply" : "dry-run")
    << ",\"table\":" << jsonString(selection.schema + '.' + selection.table)
    << ",\"matched_rows\":" << matched << ",\"deleted_rows\":" << deleted << ",\"related_actions\":[";
  for (std::size_t i = 0; i < actions.size(); ++i) {
    if (i) std::cout << ',';
    std::cout << "{\"relation\":" << jsonString(actions[i].relation) << ",\"action\":" << jsonString(actions[i].action) << '}';
  }
  std::cout << "]}\n";
}

} // namespace cleaner
