// @ts-check

import test from "node:test";
import assert from "node:assert/strict";
import { popupFeatures } from "../src/browser/cloud.mjs";

test("OAuth requests a centered portrait popup without an opener or a referrer", () => {
  const features = popupFeatures({
    screenX: 80, screenY: 40, outerWidth: 1280, outerHeight: 920,
    screen: { availWidth: 1440, availHeight: 1040, availLeft: 0, availTop: 0 }
  }).split(",");
  for (const feature of ["popup=yes", "noopener", "noreferrer", "scrollbars=yes", "resizable=yes",
    "width=720", "height=940", "left=360", "top=30"]) assert(features.includes(feature), feature);
});

test("OAuth fits a short secondary screen without moving to the primary display", () => {
  const features = popupFeatures({
    screenX: -360, screenY: 400, outerWidth: 640, outerHeight: 520,
    screen: { availWidth: 1280, availHeight: 768, availLeft: -1280, availTop: 0 }
  });
  assert.match(features, /width=720,height=672,left=-720,top=96/u);
});

test("sign-in uses the available width on phones", () => {
  const features = popupFeatures({
    screenX: 0, screenY: 0, outerWidth: 390, outerHeight: 844,
    screen: { availWidth: 390, availHeight: 844, availLeft: 0, availTop: 0 }
  });
  assert.match(features, /width=390,height=748,left=0,top=48/u);
});
