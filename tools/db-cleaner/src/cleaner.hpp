#pragma once

#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace cleaner {

struct Error : std::runtime_error {
  int exitCode;
  Error(int code, const std::string& message) : std::runtime_error(message), exitCode(code) {}
};

struct Selection {
  std::string schema;
  std::string table;
  std::string predicate;
  std::string sqlTable() const { return "\"" + schema + "\".\"" + table + "\""; }
};

struct Options {
  bool help = false;
  bool apply = false;
  bool allowRelated = false;
  std::uint64_t maxRows = 1000;
  std::optional<std::uint64_t> expectRows;
  std::uint64_t timeoutMs = 30000;
  std::string expression;
};

Selection parseSelection(const std::string& expression);
Options parseOptions(const std::vector<std::string>& arguments);
void runCleanup(const Options& options, const Selection& selection, const std::string& databaseUrl);
std::string helpText();

} // namespace cleaner
