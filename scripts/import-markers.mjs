// Copies the live marker files into the emulated bucket, for running the site locally.
import { execFileSync } from "node:child_process";

for (let season = 1; season <= 11; season++) {
	const res = await fetch(`https://hc-cdn-cf.dinip.pt/season${season}/markers.json`);
	if (!res.ok) throw new Error(`Season ${season}: ${res.status}`);
	execFileSync("node_modules/.bin/wrangler", ["r2", "object", "put", `local/season${season}/markers.json`, "--pipe", "--local"], { input: await res.text(), stdio: ["pipe", "ignore", "inherit"] });
	console.log(`Season ${season} copied`);
}
