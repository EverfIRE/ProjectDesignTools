# Mindmap parser fixtures

All files in this directory are authored minimal test data for this project, not copies of third-party documents and not claimed to be exports captured from a desktop XMind installation.

| File | Purpose |
| --- | --- |
| `modern.json` | XMind modern sheets, attached/detached topics, relationships and warnings |
| `legacy.xml` | XMind legacy XML sheets, namespaced attributes, floating topics and relationships |
| `freemind.mm` | FreeMind/Freeplane nodes, rich titles, notes, links and arrowlink |
| `freeplane-template.mm` | Authored three-node Chinese Freeplane-style tree |
| `sample.opml` | OPML title, nested outlines, multiple roots and RSS/link attributes |

Structures were checked against primary sources listed in `docs/MINDMAP_FORMATS.md`: XMind's official JavaScript and Python SDKs, Freeplane's own format documentation and LinkBuilder, and Dave Winer's OPML specification.

A separate actual Freeplane fixture was verified outside the repository and is not redistributed:

- Source: https://github.com/freeplane/freeplane/blob/64d510ec0b661a5033b0e59b236e88c041d1bd86/freeplane_framework/src/test/resources/templateFile.mm
- Git blob: `f3ca05fc495ddca78ce327115851f8282edb287e`
- SHA-256: `4236ca657f8215541979f064a99e8f96bb565f3411fdd7899b32049c9ec09a6b`
- Upstream license: GPL v2, https://github.com/freeplane/freeplane/blob/1.12.x/license.txt
- Observed result: one document, one `hello template` node, no edges, accepted by `applyOperations` when added to an existing valid project.
