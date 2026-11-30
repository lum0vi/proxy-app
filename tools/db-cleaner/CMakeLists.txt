cmake_minimum_required(VERSION 3.16)
project(ksapi_db_cleaner VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
find_package(PostgreSQL REQUIRED)

add_library(cleaner_expression src/expression.cpp)
target_include_directories(cleaner_expression PUBLIC src)
target_compile_options(cleaner_expression PRIVATE -Wall -Wextra -Wpedantic -Werror)

add_executable(ksapi-db-cleaner src/main.cpp src/database.cpp)
target_link_libraries(ksapi-db-cleaner PRIVATE cleaner_expression PostgreSQL::PostgreSQL)
target_compile_options(ksapi-db-cleaner PRIVATE -Wall -Wextra -Wpedantic -Werror)
install(TARGETS ksapi-db-cleaner RUNTIME DESTINATION bin)

include(CTest)
if(BUILD_TESTING)
  add_executable(cleaner-expression-tests tests/expression_test.cpp)
  target_link_libraries(cleaner-expression-tests PRIVATE cleaner_expression)
  target_compile_options(cleaner-expression-tests PRIVATE -Wall -Wextra -Wpedantic -Werror)
  add_test(NAME expression COMMAND cleaner-expression-tests)
  find_package(Python3 COMPONENTS Interpreter REQUIRED)
  add_test(NAME postgres-integration COMMAND ${Python3_EXECUTABLE}
    ${CMAKE_CURRENT_SOURCE_DIR}/tests/integration.py $<TARGET_FILE:ksapi-db-cleaner>)
  set_tests_properties(postgres-integration PROPERTIES SKIP_RETURN_CODE 77 TIMEOUT 120)
endif()
