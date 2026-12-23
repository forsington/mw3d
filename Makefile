# The atlas prototype. Needs the stars on disk (pipeline/README.md), then:
#   make atlas   build the viewer's files if missing, start the card server (5178) and the viewer (5177)
#   make files   rebuild the viewer's files from data/stars/ (stars.bin, star types, cards, names, structures)
#   make serve   build the viewer and run the production server on http://127.0.0.1:5185
#   make deploy  build, send and start the production server (deploy/README.md)

.PHONY: atlas
atlas:
	test -f data/look/stars.bin || $(MAKE) files
	cd pipeline && uv run ../viewer/cards.py & cd viewer && pnpm install && pnpm dev; kill %1 2>/dev/null || true

.PHONY: files
files:
	cd pipeline && uv run ../viewer/export.py
	cd pipeline && uv run ../viewer/star_types.py
	cd pipeline && uv run ../viewer/cards.py --build
	cd pipeline && uv run ../viewer/structures.py

.PHONY: check
check:
	cd viewer && pnpm install && pnpm check
	cd pipeline && uv run test_recipe.py
	cd pipeline && uv run test_stars.py
	cd pipeline && uv run test_clusters.py
	cd pipeline && uv run test_fetch_bulk.py
	cd pipeline && uv run test_sample.py
	cd pipeline && uv run test_tiles.py
	cd pipeline && uv run test_layers.py
	cd server && uv run test_serve.py

.PHONY: serve
serve:
	cd viewer && pnpm install && pnpm build
	cd server && uv run serve.py

.PHONY: deploy
deploy:
	deploy/deploy.sh
