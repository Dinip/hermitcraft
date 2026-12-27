import { defineConfig } from "astro/config";

// https://astro.build/config
export default defineConfig({
	devToolbar: { enabled: false },
	compressHTML: true, // the default joins words that are on separate lines
});
