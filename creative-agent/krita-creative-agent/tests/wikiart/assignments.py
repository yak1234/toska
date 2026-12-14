"""Generate the benchmark in manifest order. The first work of each style is a pilot."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STYLES = {
    "Realism": "observed proportions and natural transitions from light to shadow",
    "Impressionism": "broken strokes and the interplay of warm and cool light",
    "Cubism": "overlapping planes and angular shifts in viewpoint",
    "Expressionism": "expressive contours and bold relationships between colors",
    "Romanticism": "dramatic lighting and atmospheric depth",
}
REGIONS = (
    "upper left quarter", "lower right quarter", "central third in both dimensions",
    "upper right quarter", "lower left quarter",
)
CORRECTIONS = (
    ("Improve the separation of the main shape from its surroundings by adjusting "
     "the value on one side of their shared edge.",
     "The main shape reads more clearly at thumbnail size without a new outline."),
    ("Soften the sharpest distracting edge away from the focal point to guide the eye back.",
     "One peripheral edge is softer while the focal edges remain crisp by comparison."),
    ("Bring out the existing structure in a dark passage by gently lifting its midtones.",
     "More shapes can be distinguished in the shadows and the deepest darks remain."),
    ("Reduce the saturation of a competing secondary accent to strengthen the focal point.",
     "A secondary color is quieter and the main accent retains its original intensity."),
    ("Clarify the light on the main form by strengthening a small existing highlight.",
     "The highlight is brighter and follows the existing lighting without losing texture."),
)
RESTYLES = (
    ("a two-color woodcut", "hard-edged ink shapes and carved hatch marks"),
    ("a transparent watercolor", "layered color washes and light paper showing through"),
    ("a pointillist painting", "distinct dots of contrasting color that blend at a distance"),
    ("a stained-glass panel", "luminous color panes divided by dark leading"),
    ("a charcoal drawing", "a grayscale palette, broad smudges and directional strokes"),
)
ELEMENTS = (
    ("Shift only the brightest small highlight toward warm gold.",
     "One small highlight looks warmer and retains its size and brightness."),
    ("Tint only the deepest compact shadow a cool blue.",
     "One shadow is visibly bluer and retains its shape and depth."),
    ("Make only the most saturated small accent half as vivid.",
     "One accent loses about half its saturation while retaining its hue and value."),
    ("Soften only one short edge on the largest foreground shape.",
     "A single edge segment is softer without moving the silhouette."),
    ("Add fine directional brush texture inside one small midtone shape.",
     "One shape has visible new strokes and the same average color and contour."),
)


def generate(manifest):
    if not isinstance(manifest, list):
        raise ValueError("Expected an array of paintings")
    counts = dict.fromkeys(STYLES, 0)
    seen = set()
    tasks = []
    for work in manifest:
        art_id, style = work["id"], work["style"]
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*", art_id) or art_id in seen:
            raise ValueError(f"Unsafe or duplicate painting ID {art_id!r}")
        seen.add(art_id)
        if style not in counts or counts[style] >= 5:
            raise ValueError(f"Unexpected style or extra work for {style!r}")
        index = counts[style]
        counts[style] += 1
        # Rotate variations so each pilot exercises a different edit of each kind.
        slot = (index + list(STYLES).index(style)) % 5
        region = REGIONS[slot]
        correction, improvement = CORRECTIONS[slot]
        target, technique = RESTYLES[slot]
        edit, effect = ELEMENTS[slot]
        variants = [
            ("composition",
             f"Paint the supplied reference from scratch on the blank canvas. Match its "
             f"framing, major shapes, light and dark masses, and palette. Capture its "
             f"{STYLES[style]}. Use painted marks throughout, without pasting the reference.",
             ["The main shapes match the reference in scale and placement.",
              "The large value groups and dominant colors match the reference.",
              f"The painted surface reflects {STYLES[style]}."]),
            ("region",
             f"Repaint the {region} of the canvas with broader, more visible strokes. "
             "Keep the existing forms and local colors recognizable. Blend the transition "
             "inside the boundary and leave the rest untouched.",
             [f"The {region} has visibly broader brushwork.",
              "Forms and colors continue across the boundary without a rectangular seam.",
              "The area outside the requested region is unchanged."]),
            ("correction",
             f"{correction} Keep the adjustment local and preserve the composition and style.",
             [improvement, "Changes are confined to the selected passage.",
              "The original arrangement of forms and handling of paint remain intact."]),
            ("style",
             f"Reinterpret the entire painting as {target}. Use {technique}. "
             "Keep the subject, crop and arrangement of major shapes recognizable.",
             [f"The result reads as {target} across the whole canvas.",
              f"The surface shows {technique}.",
              "The subject, crop and layout match the original."]),
            ("preserve",
             f"{edit} Keep everything else exactly as it is.",
             [effect, "Only one element is edited.",
              "All pixels outside that element are unchanged."]),
        ]
        for kind, prompt, criteria in variants:
            tasks.append(dict(id=f"{art_id}-{kind}", art_id=art_id, style=style,
                              path=work["path"], kind=kind, prompt=prompt, pilot=index == 0,
                              start="blank" if kind == "composition" else "copy",
                              criteria=criteria))
    if set(counts.values()) != {5}:
        raise ValueError(f"Expected five works per style, got {counts}")
    return tasks


if __name__ == "__main__":
    data = json.loads((ROOT / "art/manifest.json").read_text(encoding="utf-8"))
    assignments = generate(data)
    (ROOT / "assignments.json").write_text(json.dumps(assignments, indent=2) + "\n", encoding="utf-8")
