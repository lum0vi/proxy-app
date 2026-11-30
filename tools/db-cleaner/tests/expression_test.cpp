#include "cleaner.hpp"

#include <functional>
#include <iostream>

namespace {
void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}
void rejects(const std::function<void()>& operation) {
  try { operation(); }
  catch (const cleaner::Error& error) {
    check(error.exitCode == 2, "Expected a usage error");
    return;
  }
  throw std::runtime_error("Accepted invalid input");
}
}

int main() {
  try {
    const auto parsed = cleaner::parseSelection(" Sessions WHERE expires_at < now() ");
    check(parsed.schema == "public" && parsed.table == "sessions", "Default schema or case folding failed");
    check(parsed.predicate == "expires_at < now()", "Predicate changed");
    check(parsed.sqlTable() == "\"public\".\"sessions\"", "Table not qualified/quoted");
    const auto qualified = cleaner::parseSelection("cleanup.records\nwhere (id > 5 AND state IN ('x', 'y'))");
    check(qualified.schema == "cleanup", "Explicit schema lost");
    for (const auto* expression : {
      "records WHERE note = '; -- /* ) ('",
      "records WHERE note = 'it''s fine'",
      R"(records WHERE note = E'can\'t; -- )')",
      R"(records WHERE "strange;--column" IS NULL)",
      "records WHERE note = $body$; /* ) '$body$",
      "records WHERE note = $$anything; -- )$$",
      "records WHERE id IN (SELECT id FROM public.other_records WHERE id > 5)",
    }) { (void)cleaner::parseSelection(expression); }
    for (const auto* expression : {
      "", "records", "records WHERE", "records WHERE   ", "DELETE FROM records WHERE true",
      "records WHERE true; DELETE FROM public.users", "records WHERE true -- remainder",
      "records WHERE true /* remainder */", "records WHERE true)", "records WHERE (true",
      "records WHERE note = 'unfinished", "records WHERE note = $$unfinished",
      "records WHERE note = $1", "records WHERE note = x$tag$) OR true --$tag$",
      "pg_catalog.pg_class WHERE true", "information_schema.tables WHERE true",
      "one.two.three WHERE true", "\"records\" WHERE true",
    }) { rejects([&]() { (void)cleaner::parseSelection(expression); }); }
    rejects([] { (void)cleaner::parseSelection(std::string("records WHERE true\0", 19)); });
    rejects([] { (void)cleaner::parseSelection("records WHERE " + std::string(65536, 'x')); });
    const auto options = cleaner::parseOptions({"--apply", "--max-rows", "15", "--expect-rows", "0",
      "--allow-related", "--timeout-ms", "100", "records WHERE false"});
    check(options.apply && options.allowRelated && options.maxRows == 15 && options.expectRows == 0
      && options.timeoutMs == 100, "Options changed");
    check(!cleaner::parseOptions({"records WHERE true"}).apply, "Default must not delete");
    check(cleaner::parseOptions({"--help"}).help, "Help requires a database/expression");
    for (const auto& args : std::vector<std::vector<std::string>>{
      {}, {"--unknown"}, {"records WHERE true", "records WHERE false"}, {"--max-rows"},
      {"--max-rows", "-1", "records WHERE true"}, {"--max-rows", "0", "records WHERE true"},
      {"--max-rows", "1000001", "records WHERE true"}, {"--expect-rows", "NaN", "records WHERE true"},
      {"--apply", "--dry-run", "records WHERE true"},
      {"--max-rows", "1", "--expect-rows", "2", "records WHERE true"},
    }) { rejects([&] { (void)cleaner::parseOptions(args); }); }
    std::cout << "Expression and CLI checks passed\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
