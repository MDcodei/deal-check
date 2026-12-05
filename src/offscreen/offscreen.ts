// Offscreen document: the service worker has no DOMParser, so fetched HTML is
// parsed here. Scripts in the parsed document never execute.

import { digestDocument } from "../shared/pageDigest";
import type { DigestRequest, DigestResponse } from "../shared/messages";

chrome.runtime.onMessage.addListener((msg: DigestRequest, _sender, sendResponse) => {
  if (msg?.target !== "offscreen" || msg.type !== "DIGEST_HTML") return false;
  let res: DigestResponse;
  try {
    const doc = new DOMParser().parseFromString(msg.html, "text/html");
    res = { ok: true, digest: digestDocument(doc, msg.url) };
  } catch (e) {
    res = { ok: false, error: (e as Error).message };
  }
  sendResponse(res);
  return false;
});
