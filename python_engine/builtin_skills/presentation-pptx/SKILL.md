---
name: presentation-pptx
description: Structure executive slide decks, speaker notes, and visual layouts cleanly before generating PPTX artifacts using workspace or script tools. Pairs with approved file write tools or python-pptx when installed; never claims a binary .pptx file was produced unless the write succeeded and was verified.
---

# Presentation & Slide Deck Design

Use this skill when planning or generating PowerPoint (`.pptx`) decks, keynote briefings, architecture reviews, or investor/project status presentations.

## Slide Structuring Rules

1. **One thesis per slide.** Title the slide with the takeaway ("Latency dropped 62% after connection pooling"), not a generic topic label ("Performance").
2. **12-word bullet cap & scannability.** Use at most 3–5 concise points or a 2-column comparison per content slide. Put detailed prose and talking points in speaker notes.
3. **Visual variety across adjacent slides.** Alternate structured layouts: Title Hero -> 3-Card Summary -> Metric Callout -> Comparison Table -> Timeline/Architecture Diagram -> Next Steps.
4. **Explicit tool honesty.** Authoring Markdown outlines (`templates/deck-outline-template.md`) works with standard file tools; generating an actual binary `.pptx` requires an available builder library (`python-pptx`) or approved generator capability in the active workspace.

## Execution Sequence

1. Clarify audience, target slide count (default 7–10 slides), and required data points.
2. Draft the slide-by-slide outline using `templates/deck-outline-template.md`.
3. If building a binary `.pptx`, generate into the requested workspace path, verify non-zero file size and slide count, and report the exact file path.
