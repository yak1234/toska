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

## Compare element layers

In **Review changes**, select **Element · name** or **Changes after foundation** and clear **Show changes**. Check it again to restore just the layers that were showing before you continue painting. If you changed the layers manually, **Leave layers as shown** exits the comparison without restoring anything. Use distinct names such as “left figure” and “right figure” for separate appearances. Edits kept under the same element name are compared together.

The foundation here is the first recorded whole-picture underpainting. The original reference stays separate. This works for newly recorded independent Toska layers. An object visible inside a flat image has no separate layer to hide. If layers are shared or have newer artist edits, use Krita’s Layers panel to inspect them.

## Find foundation elements

After Agent finishes a whole-picture underpainting, **Find foundation elements** sends one unguided view to the configured Finder model. This can add time and provider charges. Turn it off in Settings to skip the automatic request.

Finder can name up to twelve visible regions, including separate instances such as a left and right doorway. The painter receives approximate canvas locations and local edits can reuse them. Check the proposed crop before painting, especially after moving a subject. A missing location can still be found on request. Undoing the foundation removes its observations.

After a local transfer, Toska records the painted layer bounds and follows the source image back through earlier edits. For hand-painted subjects, use consistent layer names such as “Woman left — coat” and “Woman left — face”. Keeping a move with several named figures preserves their separate layers. Undo restores the previous registry entries.

Relative depth runs from 0 (far) to 1 (near). It comes from an approved placement matching the painted source and footprint, a Finder estimate on the foundation, or the painter’s estimate for a named hand-painted subject. Missing depth stays unknown. These records live in the chat, so opening a painting by itself does not import its registry. No extra image request is needed for local moves.

Scene inventories and composition plans can use up to 32,768 output tokens, subject to the model’s limit. Toska discards truncated replies. The separate limit for short folder notes is 600 tokens.

### Scene relationships

Ask “What depends on the man?” or “Which figure stands in front of the right doorway?” in the painting chat. The assistant can use `query_scene` with a registered name or alias and one or two hops. Links point from one named subject to another. Finder and the painter can report observations such as a figure facing another or casting a shadow. These carry a confidence score. Layer IDs and source ancestry come from the host. Check the painting before changing related elements.

Toska saves the scene registry and relationships in embedded SurrealDB. It records which move supplied an observation. Replacing or undoing a subject invalidates its earlier links. Queries return up to 48 edges and flag truncation. The local traversal can answer for an unsaved move or a filtered canvas. The model has no raw database access.

## Visual progress in Agent

On Apple Silicon choose **More → Set up Clipstral** to download the pinned model, projector and jinfer runtime (about 1.34 GB). Install FFmpeg on the standard Homebrew path. The runner uses authenticated loopback and processes images locally. If setup or inference fails, there is no substitute score.

After a painting move, Agent compares the whole request and up to eight registered regions in matching before and after previews. New and explicitly named subjects take priority. Direct assets get an additional source comparison. The next painting request can include compact measurements from the last kept move. Use these as cues to inspect an area. A high score cannot certify object count, placement or brushwork, and an intentional creative change can lower the score.

## Local chat history

The first startup migrates this profile’s chat records and ordered session entries into embedded SurrealDB under `chat-history/`. The app checks the saved content before switching the index. A new profile starts empty. Toska updates include the migration code only. No conversation database is downloaded. The same embedded store holds the chat list, prefix search data, transcript order, image bytes and links. Each chat keeps recovery receipts in `turn-history/` and native painting operations in `paint-journal/`. Toska reads older SQLite records locally during migration and leaves the originals in place. Allow extra disk space for a second copy during the upgrade. If history is missing or damaged, restore the complete matching backup.

Existing chats move their scene data on the next save. Use chat export to transfer a conversation. When making a manual backup, close Toska first and include the entire data directory, especially `chat-history/`, `scene-memory/`, `catalog-version` and `chats/`, together with the painting files. Older builds cannot read the new scene records.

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
