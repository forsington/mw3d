build:
	go build -o bin/mw3d
run:
	go run ./...

.PHONY: lint
lint:
	golangci-lint run --timeout 3m --fix ./...

.PHONY: test
test:
	 go test ./... -coverprofile=coverage.out

.PHONY: ready
ready: lint test build

# PROTOTYPE (ticket #9, throwaway branch only): three looks for the stars. Needs data/look from export.py.
.PHONY: look
look:
	cd pipeline && uv run ../prototype/look/export.py
	cd prototype/look && pnpm install && pnpm dev

# PROTOTYPE (ticket #10, throwaway branch only): the star card and search on top of the look. Card server on 5178.
.PHONY: card
card:
	test -f data/look/stars.bin || (cd pipeline && uv run ../prototype/look/export.py)
	cd pipeline && uv run ../prototype/look/cards.py & cd prototype/look && pnpm install && pnpm dev; kill %1 2>/dev/null || true
