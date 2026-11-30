#include "cleaner.hpp"

#include <cstdlib>
#include <exception>
#include <iostream>

int main(int argc, char** argv) {
  try {
    const auto options = cleaner::parseOptions(std::vector<std::string>(argv + 1, argv + argc));
    if (options.help) { std::cout << cleaner::helpText(); return 0; }
    const auto selection = cleaner::parseSelection(options.expression);
    const char* connection = std::getenv("DATABASE_URL");
    if (!connection || !*connection) throw cleaner::Error(2, "Set DATABASE_URL in the environment; do not pass credentials as arguments.");
    cleaner::runCleanup(options, selection, connection);
    return 0;
  } catch (const cleaner::Error& error) {
    std::cerr << "Cleanup error: " << error.what() << '\n';
    return error.exitCode;
  } catch (const std::exception&) {
    std::cerr << "Cleanup failed unexpectedly. No database details or credentials were printed.\n";
    return 1;
  }
}
