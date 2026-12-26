# List all commands
default:
    @just --list

# Install packages and start the databases
setup: db-up
    bun install

# Build and run the app, and rebuild on changes: http://localhost:5000
dev: db-up
    bun run dev

# Compile TypeScript into dist/
build:
    bun run build

# Run the app from dist/
start: db-up build
    bun run start:prod

# Build the app and run all tests
test: db-up
    bun run test

# Accept changed page snapshots
test-update: db-up build
    bun test --update-snapshots

# Check types and lint rules
check:
    bun run typecheck
    bun run lint

# Check packages for known vulnerabilities, except the one that src/db.ts blocks
audit:
    bun audit --ignore=GHSA-qmhq-mh7j-xr7c

# Start MongoDB, InfluxDB and Redis
db-up:
    docker compose up --detach --wait

# Stop the databases and keep their data
db-down:
    docker compose down

# Replace local data with production data: just db-pull [influx] [mongo]
db-pull *targets:
    scripts/pull-prod-data.sh {{ targets }}
