/// <reference types="vite/client" />

// @crxjs/vite-plugin: importing a script with ?script returns its output path
// for chrome.scripting.executeScript.
declare module "*?script" {
  const path: string;
  export default path;
}
