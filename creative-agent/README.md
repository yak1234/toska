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

## Place subjects in depth

Ask Agent to arrange your source images. Describe the foreground and background, where each subject stands, and whether a subject appears more than once. The two previews can reuse a pose at different scales and draw nearer figures over farther ones. For a previously adapted foundation with recorded source history, Agent uses the adaptation in place of its original.

To check feet against a visible floor, enable **Check floor depth** in Settings. This allows a one-time download of [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) (about 50 MB) on the first eligible preview. Depth estimation runs locally. The usual visual planning request still goes to your configured model.

The check applies when the planner identifies a common floor and gives upright subjects explicit heights and foot positions. Toska looks for a floor boundary under the subjects. When the evidence agrees, it can move the group down together without changing its scale or spacing. It keeps the planned positions if depth is unavailable or uncertain. Review the feet and silhouettes before approving, especially on stairs or reflective floors. Selecting a preview still leaves the painting plan for review.

## Tests

`agent/ci.sh` at the root of the repository runs everything. To run one part:

```sh
cd krita-creative-agent
npm run test:unit                      # the companion's tests
npx tsc --noEmit -p .                  # its typecheck
uv run --with pyqt5 --with pillow --with numpy --with httpx --with opencv-python-headless \
    python -m unittest discover -s tests -p 'test_*.py'   # the plugin's tests
```
