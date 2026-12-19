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
