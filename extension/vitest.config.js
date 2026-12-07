// The extension's one test file, run on its own: `npx vitest run --root extension` from the repository root.
// Without this file Vitest walks up to the site's config, which only looks under tests/.
const config = {
  test: {
    environment: "node",
    include: ["lib/**/*.test.js"],
  },
};

export default config;
