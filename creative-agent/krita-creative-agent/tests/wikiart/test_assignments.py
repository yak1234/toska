import unittest

from assignments import generate


class AssignmentTests(unittest.TestCase):
    def setUp(self):
        styles = ["Realism", "Impressionism", "Cubism", "Expressionism", "Romanticism"]
        self.works = [
            dict(id=f"sample-{style}-{i}", style=style, path=f"art/images/{style}-{i}.jpg",
                 source="synthetic", sha256="0" * 64)
            for i in reversed(range(5)) for style in styles
        ]

    def test_matrix(self):
        tasks = generate(self.works)
        self.assertEqual(tasks, generate(self.works))
        self.assertEqual(len(tasks), 125)
        self.assertEqual(len({t["id"] for t in tasks}), 125)
        for i, work in enumerate(self.works):
            group = [t for t in tasks if t["art_id"] == work["id"]]
            self.assertEqual({t["kind"] for t in group},
                             {"composition", "region", "correction", "style", "preserve"})
            for t in group:
                self.assertEqual(t["style"], work["style"])
                self.assertEqual(t["path"], work["path"])
                self.assertIs(t["pilot"], i < 5)
                self.assertEqual(t["start"], "blank" if t["kind"] == "composition" else "copy")
                self.assertRegex(t["id"], r"^[a-zA-Z0-9][a-zA-Z0-9_-]*$")
                self.assertTrue(t["prompt"].strip())
                self.assertGreaterEqual(len(t["criteria"]), 2)
                self.assertTrue(all(c.strip() for c in t["criteria"]))

    def test_pilot_diversity(self):
        pilots = [t for t in generate(self.works) if t["pilot"]]
        self.assertEqual(len(pilots), 25)
        self.assertEqual(len({t["prompt"] for t in pilots}), 25)

    def test_invalid_manifest(self):
        first = self.works[0]
        for invalid in (self.works[:-1], self.works + [dict(first, id="extra")],
                        [dict(first, style="other")] + self.works[1:],
                        [dict(first, id="../bad")] + self.works[1:],
                        [dict(first, id=self.works[1]["id"])] + self.works[1:]):
            with self.subTest(first=invalid[0]["id"], size=len(invalid)):
                with self.assertRaises(ValueError):
                    generate(invalid)


if __name__ == "__main__":
    unittest.main()
