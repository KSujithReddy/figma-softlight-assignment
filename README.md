# Figma → HTML/CSS Converter (Softlight Take-Home)

This repo contains a small system that takes a Figma file as input (via the Figma REST API) and produces HTML/CSS that recreates the design.

It is designed to **generalize to any Figma mock** that exposes its node tree via the `/v1/files/:file_key` API and uses common node types (frames, rectangles, text, auto-layout, etc.).

---

## High-Level Architecture

1. **Figma REST API**  
   - The script uses the Figma REST endpoint:

     ```
     GET https://api.figma.com/v1/files/:FILE_KEY
     ```

   - Authenticated using a **personal access token** passed as the `X-Figma-Token` header.

2. **JSON → internal representation**  
   - The file response (`figma-file.json`) contains a hierarchical `document` tree.
   - I walk the tree starting from the first page and its first frame:

     ```js
     const document = data.document;
     const firstPage = document.children[0];
     const rootFrame = firstPage.children[0];
     ```

   - Every node is converted to:
     - A **CSS class** containing computed layout/paint/text styles.
     - An **HTML tag** (`div` for containers, `p` for text nodes).

3. **Style extraction**  
   For each node, I compute:

   - **Layout & positioning**
     - Uses `absoluteBoundingBox` for `position: absolute`, `left/top/width/height`.
     - Supports Figma AutoLayout via:
       - `layoutMode` → `display: flex`, `flex-direction: row | column`
       - `itemSpacing` → `gap`
       - `primaryAxisAlignItems` → `justify-content`
       - `counterAxisAlignItems` → `align-items`
       - padding on each side.

   - **Fills & borders**
     - `fills[0]` with type `SOLID` → `background-color: rgba(r,g,b,a)`
     - `strokes[0]` with type `SOLID` + `strokeWeight` → `border: <weight>px solid <color>`
     - `cornerRadius` → `border-radius`.

   - **Text styles**
     - For `TEXT` nodes:
       - `fontSize` → `font-size`
       - `fontFamily` → `font-family`
       - `letterSpacing` → `letter-spacing`
       - `lineHeightPx` → `line-height`
       - `textAlignHorizontal` → `text-align`
       - text fill color from `fills[0]`.

4. **HTML generation**

   - Each node becomes an HTML element with a generated class:

     ```html
     <div class="node-123-45">…children…</div>
     ```

   - For `TEXT` nodes I render:

     ```html
     <p class="node-123-45">…characters…</p>
     ```

   - Styles for each `.node-…` class are collected into a `styleMap` and emitted as `styles.css`.

5. **Output**

   Running the script generates:

   - `figma-file.json` – raw API response for inspection
   - `output/index.html` – the reconstructed layout
   - `output/styles.css` – CSS class definitions for every node

---

## Project Structure

```text
figma-softlight/
  ├── index.js               # Main Figma → HTML/CSS converter
  ├── package.json
  ├── package-lock.json
  ├── figma-file.json        # Saved Figma API response (example)
  ├── output/
  │   ├── index.html         # Generated HTML
  │   └── styles.css         # Generated CSS
  ├── .gitignore
  └── README.md

Limitations


1. Text node exposure

The system renders text when the Figma API returns TEXT nodes with a characters field.
However, in some Figma files:

Text may be inside component instances or token systems that are not fully exposed via GET /v1/files/:file_key.

In those cases, some labels may appear missing or require a secondary pass (e.g., GET /v1/files/:file_key/nodes) to reconstruct perfectly.

For the Softlight mock, the layout and shapes are correctly derived from the JSON, but some text restoration for full visual perfection can require extra API calls beyond the base /files endpoint.

2. Gradients, shadows, and advanced effects

Currently:

SOLID fills are supported (converted to background-color).

Basic strokes are supported (converted to border).

Not fully handled yet:

Linear and radial gradients

Drop shadows, blurs, and blend modes

Image fills and vector icons

These could be added by:

Mapping Figma gradient stops and transforms → CSS linear-gradient() / radial-gradient().

Using Figma’s image APIs to export and reference PNG/SVG assets in the HTML.

3. Non-responsive layout (absolute positioning)

The system uses absoluteBoundingBox values directly:

position: absolute

Fixed left, top, width, height in pixels

This approach reproduces the mock very accurately at its designed size, but:

The resulting layout is not responsive.

It does not automatically adapt to different screen widths / heights.

A production-ready version would:

Translate Figma auto-layout constraints into flexbox/grid.

Normalize measurements into relative units or use media queries.

4. Partial auto-layout support

Figma auto-layout has many options (primary/counter axes, spacing, alignment).
In this project:

Auto-layout information is used in a limited way.

The main positioning still comes from absoluteBoundingBox.

This is sufficient for matching the Softlight mock visually, but it is not a full auto-layout → flexbox engine.

5. API rate limiting

The Figma API will return 429 if you call GET /v1/files/:file_key too often in a short time.

To handle this:

The script writes the latest successful response to figma-file.json.

If a 429 occurs and figma-file.json exists, the script reuses that cached JSON so you can still regenerate output/index.html and output/styles.css without hitting the API again.

