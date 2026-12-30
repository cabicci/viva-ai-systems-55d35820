import { PGlite } from "@electric-sql/pglite";
import { verifySeed, errorCode } from "./session.mjs";
const out = document.getElementById("result");
let phase = "bundle";
async function start() {
  const data = JSON.parse(document.getElementById("seed").textContent);
  const bytes = key => Uint8Array.fromBase64(data[key]);
  phase = "engine";
  const db = await PGlite.create({
    pgliteWasmModule: await WebAssembly.compile(bytes("engine")),
    initdbWasmModule: await WebAssembly.compile(bytes("initdb")),
    fsBundle: new Blob([bytes("assets")]),
    loadDataDir: new Blob([bytes("database")], { type: "application/x-gzip" })
  });
  const boot = Math.round(performance.now());
  await verifySeed(db, data.people, name=>{phase=name;});
  phase="close";
  await db.close();
  out.textContent = "PASS " + boot + " 5";
}
start().catch(e => {out.textContent = "FAIL " + phase + " " + errorCode(e);});
