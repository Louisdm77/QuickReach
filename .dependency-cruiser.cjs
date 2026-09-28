/**
 * Architectural boundaries for the QuickReach modular monolith.
 *
 * - No circular dependencies anywhere.
 * - A module may import another module only through its public `index.ts`.
 * - `platform` (cross-cutting infrastructure) must never depend on domain modules.
 * - `ui` (design system) must never depend on domain modules.
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependencies make modules impossible to extract later.",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-cross-module-internals",
      severity: "error",
      comment: "Modules talk to each other through their public entry points (index.ts, and server.ts for server-only code).",
      from: { path: "^src/modules/([^/]+)/" },
      to: {
        path: "^src/modules/([^/]+)/",
        pathNot: ["^src/modules/$1/", "^src/modules/[^/]+/(index|server)\\.ts$"],
      },
    },
    {
      name: "app-uses-module-public-api",
      severity: "error",
      comment: "Routes import modules through their public entry points only.",
      from: { path: "^src/app/" },
      to: { path: "^src/modules/[^/]+/(?!(index|server)\\.ts$)" },
    },
    {
      name: "platform-is-domain-free",
      severity: "error",
      comment: "Platform code is shared infrastructure and cannot know about business domains.",
      from: { path: "^src/platform/" },
      to: { path: "^src/(modules|app)/" },
    },
    {
      name: "ui-is-domain-free",
      severity: "error",
      from: { path: "^src/ui/" },
      to: { path: "^src/(modules|app)/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "\\.(test|spec)\\.tsx?$" },
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "require", "node", "default"] },
  },
};
