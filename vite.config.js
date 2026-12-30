import { defineConfig, loadEnv } from "vite";

// Serves /api from the Vite dev server, so `npm run dev` needs no second process
const devApi = (mode) => ({
  name: "dev-api",
  apply: "serve",
  async configureServer(server) {
    const { createApi } = await import("./server/api.js");
    server.middlewares.use("/api", createApi(loadEnv(mode, process.cwd(), "TURSO_")));
  },
});

export default defineConfig(({ mode }) => ({
  plugins: [devApi(mode)],
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        puzzle: "puzzle.html",
      },
    },
  },
}));
