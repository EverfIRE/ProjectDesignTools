# 理线 LinkWeave design

Build the requested LAN collaborative Markdown graph editor. Decisions made by implementer: use Mermaid flowchart as a portable general graph format; a custom SVG editor preserves manual layout in comments and JSON; a Node server handles authenticated project rooms and persistence. These are reasonable implementation defaults, not additional user preferences.

The unified graph model covers directed, undirected, cyclic, acyclic and complete graphs. Standard Mermaid preview handles other Mermaid diagram families as source-editable previews; semantic draggable editing applies to supported node-edge graphs. Invalid or unsupported input must not silently destroy data.

Approaches considered: a static offline editor cannot provide cross-device collaboration; a cloud-first app complicates offline LAN deployment; choose a standalone Node service with bundled browser assets and password rooms. Entire install ships with source and launch scripts. No external services at runtime.

Primary constraints and exact implementation interfaces are in ../../CONTRACT.md. Distinguish personal demo state from real shared rooms. Other Markdown renderers own their automatic layout; export metadata preserves positions only in LinkWeave.
