import path from "node:path";
// WP-C3 calibration runs (read only on the eval database): `npx vitest run --config scripts/alexa-v2/calibration/vitest.config.mjs`.
export default {
  root: path.resolve(import.meta.dirname, "../../.."),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "../../../src") } },
  test: { environment: "node", include: ["scripts/alexa-v2/calibration/*.calib.ts"], watch: false, testTimeout: 1_200_000 },
};
