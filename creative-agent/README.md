# Toska's agent

This folder holds everything in Toska that is not Krita itself, from the plugin inside the app to the companion that runs the
agents.

| Folder | What it is |
|---|---|
| `krita-mcp/` | The Python plugin inside Toska (`krita-plugin/kritamcp`, with the agent panel and its painting tools) and an MCP server for development (`server.py`) |
| `krita-creative-agent/` | The companion: the agents on Agent Pi, decision models, tracing, effects, and their tests |
| `krita-native/` | A native helper for stock Krita 5.3.3, kept for the plugin-only branch (Toska has these abilities built in) |
| `docs/` | Branding and the example painting |
| `openspec/` | Designs and task lists for each change (finished ones in `openspec/changes/archive/`) |

The plugin and the companion find each other as siblings, so keep them side by side.

## Inspecting a painting

Attach the current canvas in **Ask** and say “Inspect the painting” or “Inspect every pixel.” With a vision model, Toska uses native inspection by default for these requests. No setting change is needed. Ordinary questions and selected-area requests keep their existing behavior.

In **Agent**, “Inspect the painting” also runs a read-only review. For whole-picture painting moves, Agent can inspect details by default. It requests a review before global refinement and reminds the painter once before final completion if coverage is missing and turns remain. Painting can continue after review. Intentional differences should be preserved. Say “skip inspection” to opt out for a move.

The painter gets an overview and overlapping close-ups at actual canvas resolution. Large canvases can take multiple turns and use more image tokens. The report counts assessed views. If the canvas changes or the review stops early, check the coverage message before relying on the result.

## Local chat history

The first startup migrates this profile’s chat records and ordered session entries into embedded SurrealDB under `chat-history/`. The app checks the saved content before switching the index. A new profile starts empty. Toska updates include the migration code only. No conversation database is downloaded. SQLite retains search metadata, ordering, image bytes and links. If history is missing or damaged, restore the complete matching backup.

Existing chats move their scene data on the next save. Use chat export to transfer a conversation. When making a manual backup, close Toska first and include the entire data directory, especially `chat-history/`, `scene-memory/`, `records.sqlite` and `chats/`, together with the painting files. Older builds cannot read the new scene records.

### SurrealDB notice

Toska includes SurrealDB 4.1.6 for local painting memory. The embedded engine ships under the Business Source License 1.1. See **More → SurrealDB license** in the companion panel or `SURREALDB-NOTICE.txt` in the companion bundle for the complete terms. No database server or cloud account is required.

## Tests

`agent/ci.sh` at the root of the repository runs everything. To run one part:

```sh
cd krita-creative-agent
npm run test:unit                      # the companion's tests
npx tsc --noEmit -p .                  # its typecheck
uv run --with pyqt5 --with pillow --with numpy --with httpx --with opencv-python-headless \
    python -m unittest discover -s tests -p 'test_*.py'   # the plugin's tests
```
