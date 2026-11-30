#include "cleaner.hpp"

#include <algorithm>
#include <charconv>
#include <cctype>
#include <fstream>

namespace cleaner {
namespace {

constexpr std::size_t expressionLimit = 65536;

bool identifierStart(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
}

bool identifierRest(char c) { return identifierStart(c) || (c >= '0' && c <= '9'); }
bool space(char c) { return std::isspace(static_cast<unsigned char>(c)); }

bool wordCharacter(char value) {
  const auto byte = static_cast<unsigned char>(value);
  return std::isalnum(byte) || value == '_' || value == '$' || byte >= 128;
}

std::string lower(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) {
    return static_cast<char>(std::tolower(c));
  });
  return value;
}

// This is a boundary check, not a SQL parser or a sandbox. PostgreSQL validates
// the expression. Keep comments/extra statements outside the surrounding WHERE.
void validatePredicate(const std::string& predicate) {
  int depth = 0;
  for (std::size_t i = 0; i < predicate.size(); ++i) {
    const char c = predicate[i];
    if (c == '\'' || c == '"') {
      const bool escapes = c == '\'' && i > 0 && (predicate[i - 1] == 'e' || predicate[i - 1] == 'E')
        && (i < 2 || !wordCharacter(predicate[i - 2]));
      bool closed = false;
      for (++i; i < predicate.size(); ++i) {
        if (escapes && predicate[i] == '\\') { ++i; continue; }
        if (predicate[i] != c) continue;
        if (i + 1 < predicate.size() && predicate[i + 1] == c) { ++i; continue; }
        closed = true;
        break;
      }
      if (!closed) throw Error(2, "Unterminated quoted value in the expression.");
      continue;
    }
    if (c == '$') {
      if (i > 0 && wordCharacter(predicate[i - 1])) {
        throw Error(2, "Dollar-quoted literals must start at a token boundary.");
      }
      const auto end = predicate.find('$', i + 1);
      const auto tag = end == std::string::npos ? std::string{} : predicate.substr(i + 1, end - i - 1);
      if (end == std::string::npos || (!tag.empty() && (!identifierStart(tag[0])
        || !std::all_of(tag.begin(), tag.end(), identifierRest)))) {
        throw Error(2, "Positional SQL parameters are not supported; use literal values.");
      }
      const auto delimiter = predicate.substr(i, end - i + 1);
      const auto close = predicate.find(delimiter, end + 1);
      if (close == std::string::npos) throw Error(2, "Unterminated dollar-quoted value.");
      i = close + delimiter.size() - 1;
      continue;
    }
    if (c == ';' || (i + 1 < predicate.size() &&
      ((c == '-' && predicate[i + 1] == '-') || (c == '/' && predicate[i + 1] == '*')
        || (c == '*' && predicate[i + 1] == '/')))) {
      throw Error(2, "Pass one WHERE expression without SQL comments or statement separators.");
    }
    if (c == '(') ++depth;
    if (c == ')' && --depth < 0) throw Error(2, "Unbalanced parentheses in the expression.");
  }
  if (depth != 0) throw Error(2, "Unbalanced parentheses in the expression.");
}

std::uint64_t number(const std::string& text, std::uint64_t minimum, std::uint64_t maximum) {
  std::uint64_t result = 0;
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), result);
  if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size() || result < minimum || result > maximum) {
    throw Error(2, "Invalid numeric option or value outside its allowed range.");
  }
  return result;
}

} // namespace

Selection parseSelection(const std::string& expression) {
  if (expression.size() > expressionLimit || expression.find('\0') != std::string::npos) {
    throw Error(2, "Expression must be at most 64 KiB and contain no NUL bytes.");
  }
  const auto invalid = [] { throw Error(2, "Expected: [schema.]table WHERE condition. Use unquoted ASCII table names."); };
  std::size_t cursor = 0;
  const auto skipSpace = [&] { while (cursor < expression.size() && space(expression[cursor])) ++cursor; };
  const auto identifier = [&] {
    if (cursor == expression.size() || !identifierStart(expression[cursor])) invalid();
    const auto start = cursor++;
    while (cursor < expression.size() && identifierRest(expression[cursor])) ++cursor;
    if (cursor - start > 63) invalid();
    return lower(expression.substr(start, cursor - start));
  };
  skipSpace();
  Selection selection{"public", identifier(), ""};
  if (cursor < expression.size() && expression[cursor] == '.') {
    ++cursor;
    selection.schema = selection.table;
    selection.table = identifier();
  }
  if (cursor == expression.size() || !space(expression[cursor])) invalid();
  skipSpace();
  if (lower(expression.substr(cursor, 5)) != "where") invalid();
  cursor += 5;
  if (cursor >= expression.size() || !space(expression[cursor])) invalid();
  skipSpace();
  auto end = expression.size();
  while (end > cursor && space(expression[end - 1])) --end;
  if (end == cursor) invalid();
  selection.predicate = expression.substr(cursor, end - cursor);
  if (selection.schema.rfind("pg_", 0) == 0 || selection.schema == "information_schema") {
    throw Error(2, "System schemas cannot be cleaned.");
  }
  validatePredicate(selection.predicate);
  return selection;
}

Options parseOptions(const std::vector<std::string>& arguments) {
  Options options;
  bool dryRun = false;
  bool hasExpression = false;
  for (std::size_t i = 0; i < arguments.size(); ++i) {
    const auto& arg = arguments[i];
    auto value = [&]() -> const std::string& {
      if (++i == arguments.size()) throw Error(2, "Missing option value.");
      return arguments[i];
    };
    if (arg == "--help" || arg == "-h") options.help = true;
    else if (arg == "--apply") options.apply = true;
    else if (arg == "--dry-run") dryRun = true;
    else if (arg == "--allow-related") options.allowRelated = true;
    else if (arg == "--max-rows") options.maxRows = number(value(), 1, 1000000);
    else if (arg == "--expect-rows") options.expectRows = number(value(), 0, 1000000);
    else if (arg == "--timeout-ms") options.timeoutMs = number(value(), 1, 3600000);
    else if (arg == "--expression-file") {
      if (hasExpression) throw Error(2, "Pass exactly one expression.");
      std::ifstream input(value(), std::ios::binary);
      if (!input) throw Error(2, "Could not read the expression file.");
      char c;
      while (input.get(c)) {
        options.expression += c;
        if (options.expression.size() > expressionLimit) throw Error(2, "Expression file exceeds 64 KiB.");
      }
      if (input.bad()) throw Error(2, "Could not read the expression file.");
      hasExpression = true;
    } else if (arg.rfind("-", 0) == 0) throw Error(2, "Unknown option. Run --help for usage.");
    else {
      if (hasExpression) throw Error(2, "Quote the complete expression as one argument.");
      options.expression = arg;
      hasExpression = true;
    }
  }
  if (options.help) return options;
  if (!hasExpression) throw Error(2, "Pass a table and WHERE expression. Run --help for usage.");
  if (dryRun && options.apply) throw Error(2, "Choose either --dry-run or --apply.");
  if (options.expectRows && *options.expectRows > options.maxRows) {
    throw Error(2, "--expect-rows cannot exceed --max-rows.");
  }
  return options;
}

std::string helpText() {
  return R"HELP(Usage: ksapi-db-cleaner [options] "[schema.]table WHERE condition"

Connection: DATABASE_URL environment variable (libpq URI/connection string).
Default: read-only preview; no rows are deleted without --apply.

  --apply                 Delete the selected rows in one transaction.
  --dry-run               Explicit read-only preview (the default).
  --max-rows N            Abort above N matches; default 1000, maximum 1000000.
  --expect-rows N         Abort unless exactly N rows match, including zero.
  --allow-related         Allow existing FK actions and DELETE triggers/rules.
                         Related changes are not included in the row limit.
  --timeout-ms N          Timeout per SQL statement; default 30000.
  --expression-file PATH  Read the expression from a UTF-8 file instead.
  --help                  Show this help without connecting to PostgreSQL.

Examples:
  ksapi-db-cleaner "sessions WHERE expires_at < now()"
  ksapi-db-cleaner --apply --expect-rows 12 "sessions WHERE expires_at < now()"
  ksapi-db-cleaner "notifications WHERE status = 'SENT' AND sent_at < now() - interval '90 days'"

Only ordinary tables without inheritance are supported. Table names are ASCII
identifiers; public is the default schema. No full SQL statements or comments.
Conditions are trusted administrative SQL, not sandboxed user input. No row
contents, predicates, or credentials are printed. See docs/DB_CLEANER_RU.md.
)HELP";
}

} // namespace cleaner
