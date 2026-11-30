FROM debian:bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates cmake make g++ libpq-dev python3 postgresql-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY CMakeLists.txt ./
COPY src ./src
COPY tests ./tests
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=ON \
    && cmake --build build --parallel 2 \
    && ctest --test-dir build -R '^expression$' --output-on-failure

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends libpq5 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 cleaner \
    && useradd --system --uid 1001 --gid cleaner cleaner
COPY --from=build /src/build/ksapi-db-cleaner /usr/local/bin/ksapi-db-cleaner
USER cleaner
ENTRYPOINT ["ksapi-db-cleaner"]
CMD ["--help"]
