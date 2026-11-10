import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
  },
  // The SSR build exists only for the test suite, which imports individual
  // modules (.test-build/lib/*.js), so keep the module tree instead of one bundle.
  build: isSsrBuild
    ? {
        minify: false,
        rollupOptions: {
          output: {
            preserveModules: true,
            preserveModulesRoot: "src",
            entryFileNames: "[name].js",
          },
        },
      }
    : undefined,
}));
