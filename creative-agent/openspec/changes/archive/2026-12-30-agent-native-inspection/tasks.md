## 1. Agent native inspection

- [x] 1.1 Enable the shared inspector, scope guard, revision checks and completion reminder.
- [x] 1.2 Document defaults and verify behavior with companion tests.
- [x] 1.3 Compare live Dev reviews and verify the release diff and specification.

Live Dev verification on the same 3,600 × 960 synthetic bookshelf used one assisted review per version, with painting and generation tools blocked. Both found the two unfinished spines and preserved pixels, layers and Redo. The candidate assessed all four views, described the specific missing lines and labels, and recommended preserving unrelated areas. The baseline also suggested unrelated shadows and contrast edits. The candidate used 139,731 reported tokens across three calls versus 62,181 across one call at d4a73967. This demonstrated more precise review and explicit coverage at higher cost. The final completion reminder and reduced-view fallback were exercised with scripted painting moves.
