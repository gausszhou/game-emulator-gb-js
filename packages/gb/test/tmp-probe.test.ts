import { it } from "vitest";
import { runBlargg } from "./helpers/blargg";

it("dmg_sound long", { timeout: 900_000 }, () => {
  const r = runBlargg("blargg/dmg_sound/dmg_sound.gb", 120000);
  console.log("### dmg_sound frames=" + r.frames + " passed=" + r.passed + " timedOut=" + r.timedOut + " text=" + JSON.stringify(r.text.slice(0, 200)));
});
