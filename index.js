// index.js
require("dotenv").config();
const axios = require("axios");
const fs = require("fs");
const path = require("path");

// ---------------- env + config ----------------

const FIGMA_TOKEN = process.env.FIGMA_TOKEN;
const FILE_KEY = process.env.FIGMA_FILE_KEY;

if (!FIGMA_TOKEN || !FILE_KEY) {
  console.error("❌ Missing FIGMA_TOKEN or FIGMA_FILE_KEY in .env");
  process.exit(1);
}

// ---------------- helpers: colors & gradients ----------------

function paintToSolidColor(paint) {
  if (!paint || paint.type !== "SOLID") return null;
  const { r, g, b } = paint.color;
  const a = paint.opacity !== undefined ? paint.opacity : paint.color.a ?? 1;
  const rr = Math.round(r * 255);
  const gg = Math.round(g * 255);
  const bb = Math.round(b * 255);
  return `rgba(${rr}, ${gg}, ${bb}, ${a})`;
}

function paintToLinearGradient(paint) {
  if (!paint || paint.type !== "GRADIENT_LINEAR" || !paint.gradientStops) {
    return null;
  }

  // Very rough: assume vertical gradient (top → bottom)
  const stops = paint.gradientStops
    .map((stop) => {
      const { r, g, b } = stop.color;
      const a =
        stop.color.a !== undefined ? stop.color.a : stop.color.opacity ?? 1;
      const rr = Math.round(r * 255);
      const gg = Math.round(g * 255);
      const bb = Math.round(b * 255);
      const pos = Math.round((stop.position ?? 0) * 100);
      return `rgba(${rr}, ${gg}, ${bb}, ${a}) ${pos}%`;
    })
    .join(", ");

  return `linear-gradient(90deg, ${stops})`;
}

// ---------------- helpers: layout + styles ----------------

/**
 * Compute basic layout styles (absolute position inside the main frame)
 */
function computeLayoutStyles(node, frameOffset) {
  const styles = {};
  const box = node.absoluteBoundingBox;

  if (box) {
    styles.position = "absolute";
    styles.left = box.x - frameOffset.x + "px";
    styles.top = box.y - frameOffset.y + "px";
    styles.width = box.width + "px";
    styles.height = box.height + "px";
  }

  // Border radius
  if (node.cornerRadius !== undefined && node.cornerRadius !== null) {
    styles["border-radius"] = node.cornerRadius + "px";
  }

  // Auto-layout → simple flexbox approximation
  if (node.layoutMode && node.layoutMode !== "NONE") {
    styles.display = "flex";
    styles["flex-direction"] = node.layoutMode === "HORIZONTAL" ? "row" : "column";

    if (node.primaryAxisAlignItems === "CENTER") {
      styles["justify-content"] = "center";
    } else if (node.primaryAxisAlignItems === "SPACE_BETWEEN") {
      styles["justify-content"] = "space-between";
    }

    if (node.counterAxisAlignItems === "CENTER") {
      styles["align-items"] = "center";
    }

    if (node.itemSpacing !== undefined) {
      styles.gap = node.itemSpacing + "px";
    }
  }

  return styles;
}

/**
 * Compute fills (solid & gradient) and strokes
 */
function computeFillAndStrokeStyles(node) {
  const styles = {};

  const fills = node.fills;
  if (Array.isArray(fills) && fills.length > 0) {
    const fill = fills[0];

    const solid = paintToSolidColor(fill);
    const gradient = paintToLinearGradient(fill);

    if (gradient) {
      styles["background-image"] = gradient;
      styles["background-size"] = "100% 100%";
      styles["background-repeat"] = "no-repeat";
    } else if (solid) {
      styles["background-color"] = solid;
    }
  }

  const strokes = node.strokes;
  if (
    Array.isArray(strokes) &&
    strokes.length > 0 &&
    node.strokeWeight !== undefined
  ) {
    const stroke = strokes[0];
    const color = paintToSolidColor(stroke);
    if (color) {
      styles.border = `${node.strokeWeight}px solid ${color}`;
    }
  }

  return styles;
}

/**
 * Text-specific styles (font, color, etc.)
 */
function computeTextStyles(node) {
  const styles = {};
  if (node.type !== "TEXT") return styles;

  const s = node.style || {};

  if (s.fontSize) styles["font-size"] = s.fontSize + "px";
  if (s.fontFamily) styles["font-family"] = `"${s.fontFamily}", system-ui, sans-serif`;
  if (s.fontWeight) styles["font-weight"] = s.fontWeight;
  if (s.lineHeightPx) styles["line-height"] = s.lineHeightPx + "px";

  const fills = node.fills;
  if (Array.isArray(fills) && fills.length > 0) {
    const col = paintToSolidColor(fills[0]);
    if (col) styles.color = col;
  }

  return styles;
}

/**
 * Merge style objects
 */
function mergeStyles(...objs) {
  const out = {};
  for (const o of objs) {
    if (!o) continue;
    for (const [k, v] of Object.entries(o)) {
      if (v === null || v === undefined) continue;
      out[k] = v;
    }
  }
  return out;
}

/**
 * Convert node → style entry in a shared style map
 */
function computeNodeStyles(node, frameOffset, styleMap) {
  const className = `node-${node.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const base = computeLayoutStyles(node, frameOffset);
  const fillStroke = computeFillAndStrokeStyles(node);
  const text = computeTextStyles(node);

  const styles = mergeStyles(base, fillStroke, text);
  styleMap[className] = styles;

  return className;
}

/**
 * Escape HTML text
 */
function escapeHtml(text) {
  if (!text) return "";
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Recursively build HTML for a node + children
 */
function nodeToHtml(node, frameOffset, styleMap) {
  const className = computeNodeStyles(node, frameOffset, styleMap);

  let tag = "div";
  let inner = "";

  if (node.type === "TEXT") {
    tag = "p";
    inner = escapeHtml(node.characters || "");
  }

  if (node.children && node.children.length > 0) {
    const childrenHtml = node.children
      .map((child) => nodeToHtml(child, frameOffset, styleMap))
      .join("");
    inner += childrenHtml;
  }

  return `<${tag} class="${className}">${inner}</${tag}>`;
}

/**
 * Convert style map → CSS string
 */
function stylesToCss(styleMap) {
  let css = `
body {
  margin: 0;
  padding: 0;
  background: #f3f3f3;
  display: flex;
  justify-content: center;
}

.phone {
  position: relative;
  width: 393px;
  height: 852px;
  background: #ffffff;
  border-radius: 40px;
  margin: 40px 0;
  box-shadow: 0 20px 40px rgba(0,0,0,0.1);
  overflow: hidden;
}

/* reset paragraphs so they don’t add default margins */
p {
  margin: 0;
}
`;

  for (const [className, styles] of Object.entries(styleMap)) {
    css += `.${className} {\n`;
    for (const [k, v] of Object.entries(styles)) {
      css += `  ${k}: ${v};\n`;
    }
    css += `}\n\n`;
  }

  return css;
}

// ---------------- main ----------------

async function main() {
  const client = axios.create({
    baseURL: "https://api.figma.com/v1",
    headers: {
      "X-Figma-Token": FIGMA_TOKEN,
    },
  });

  let data;

  try {
    console.log("🟡 Connecting to Figma...");
    const res = await client.get(`/files/${FILE_KEY}`);
    data = res.data;
    fs.writeFileSync("figma-file.json", JSON.stringify(data, null, 2));
    console.log("✅ Saved figma-file.json");
  } catch (err) {
    const status = err.response?.status;
    console.error(
      "❌ Error:",
      status
        ? `{ status: ${status}, err: '${err.response.data?.err || err.message}' }`
        : err.message
    );

    // If rate-limited but we already have figma-file.json, reuse it
    if (status === 429 && fs.existsSync("figma-file.json")) {
      console.log("🟡 Using cached figma-file.json (no API call).");
      data = JSON.parse(fs.readFileSync("figma-file.json", "utf8"));
    } else {
      process.exit(1);
    }
  }

  const document = data.document;
  const firstPage = document.children[0];

  // pick the main "Sign in" frame
  const rootFrame =
    firstPage.children.find((c) => c.type === "FRAME") || firstPage.children[0];

  if (!rootFrame || !rootFrame.absoluteBoundingBox) {
    console.error("❌ Could not find a FRAME with absoluteBoundingBox.");
    process.exit(1);
  }

  const frameOffset = {
    x: rootFrame.absoluteBoundingBox.x,
    y: rootFrame.absoluteBoundingBox.y,
  };

  const styleMap = {};
  const rootHtml = nodeToHtml(rootFrame, frameOffset, styleMap);
  const css = stylesToCss(styleMap);

  const outDir = path.join(__dirname, "output");
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir);
  }

  const htmlDoc = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Softlight Figma Export</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <div class="phone">
${rootHtml}
    </div>
  </body>
</html>
`;

  fs.writeFileSync(path.join(outDir, "index.html"), htmlDoc);
  fs.writeFileSync(path.join(outDir, "styles.css"), css);

  console.log("✅ Generated output/index.html and output/styles.css");
}

main().catch((err) => {
  console.error("❌ Unhandled error:", err.message);
  process.exit(1);
});
