"use strict";

const { contextBridge, ipcRenderer } = require("electron");

/**
 * The only surface the web app gets. No Node, no fs, no child_process.
 * Every value crossing this bridge is JSON or base64.
 */
const printers = {
  list: (options) => ipcRenderer.invoke("printers:list", options ?? { refresh: false }),
  selection: () => ipcRenderer.invoke("printers:selection"),
  select: (printerId) => ipcRenderer.invoke("printers:select", printerId),
  clear: () => ipcRenderer.invoke("printers:clear"),
  probe: (printerId) => ipcRenderer.invoke("printers:probe", printerId),
  print: (printerId, base64) => ipcRenderer.invoke("printers:print", printerId, base64),
  onChanged: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("printers:changed", handler);
    return () => ipcRenderer.removeListener("printers:changed", handler);
  },
};

contextBridge.exposeInMainWorld("stkDesktop", {
  version: process.versions.electron,
  platform: process.platform,
  arch: process.arch,
  printerEngine: "windows-spooler",
  printers,
  app: {
    print: () => ipcRenderer.invoke("window:print"),
  },
  updates: {
    check: () => ipcRenderer.invoke("updates:check"),
    state: () => ipcRenderer.invoke("updates:state"),
    install: () => ipcRenderer.invoke("updates:install"),
    onState: (listener) => {
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on("updates:state", handler);
      return () => ipcRenderer.removeListener("updates:state", handler);
    },
  },
});
