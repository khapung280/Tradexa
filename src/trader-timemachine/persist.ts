import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { TraderTimemachineError } from "./errors.js";
import { DEFAULT_TM_PATH, type TmDocument } from "./types.js";

export function writeTimemachineDocument(path: string, doc: TmDocument): void {
  atomicWriteJson(path, doc);
}

export function readTimemachineDocument(path = DEFAULT_TM_PATH): TmDocument {
  if (!existsSync(path)) throw new TraderTimemachineError(`no ${path}: run timemachine run --write first`);
  try {
    const doc = JSON.parse(readFileSync(path, "utf8")) as TmDocument;
    if (doc.mc?.bands === undefined) throw new Error("missing bands");
    return doc;
  } catch {
    throw new TraderTimemachineError(`${path} is not a time machine result`);
  }
}
