import "./index.css";
import "./fonts.css";

import React from "react";
import { createRoot } from "react-dom/client";

import App from "./App.jsx";
import { appConfig } from "./config.js";
import root from "./data/root-data.js";
import { BRAND_NAMES, getIdentity } from "./utils/brand.js";
import { applyDocumentLocale } from "./utils/locale.js";
import { applyPalette, getPalette } from "./utils/palette.js";
import { isAdminPage } from "./utils/stage-api.js";

root.settings.load();
// Changing the document language invalidates prepared fonts in WebKit.
applyDocumentLocale();
document.title = `${BRAND_NAMES[getIdentity()]} ${appConfig.version}`;
applyPalette(getPalette());

if (!isAdminPage && "serviceWorker" in navigator) {
	navigator.serviceWorker.register("/sw.js?v=" + encodeURIComponent(appConfig.version));
}

// All six subsets are embedded in the stylesheet. Decode them before the
// first render, including scripts that may only appear in a name or message.
const fonts = Array.from(document.fonts).filter((face) => face.family === "Roboto Flex");
await Promise.allSettled(fonts.map((face) => face.load()));

createRoot(document.getElementById("root")).render(<App />);
