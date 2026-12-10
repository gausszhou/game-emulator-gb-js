import { defineConfig } from "vite";

/**
 * GitHub Pages 的站点地址是 `https://<user>.github.io/<repo>/`，
 * 资源必须带上仓库前缀；本地开发仍然走根路径。
 *
 * 用 `vite build --mode pages` 触发（见 package.json 的 `build:pages`）。
 */
const PAGES_BASE = "/game-emulator-gb-js/";

/** 开发服务器端口。 */
const DEV_PORT = 4291;

export default defineConfig(({ mode }) => ({
  base: mode === "pages" ? PAGES_BASE : "/",
  server: {
    port: DEV_PORT,
  },
  preview: {
    port: DEV_PORT,
  },
  build: {
    outDir: "dist",
  },
}));
