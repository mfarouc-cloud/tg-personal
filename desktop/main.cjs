// HBOLT desktop (Electron) — standalone Windows app wrapping the built web client.
// The built app is served over a secure custom protocol (app://) instead of file://,
// so Vite's ES-module scripts load correctly.
const { app, BrowserWindow, shell, protocol, net } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1120,
    height: 800,
    minWidth: 360,
    autoHideMenuBar: true,
    title: "HBOLT",
    backgroundColor: "#05080D",
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.loadURL("app://hbolt/index.html");
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  protocol.handle("app", (request) => {
    let rel = decodeURIComponent(new URL(request.url).pathname);
    if (rel === "/" || rel === "") rel = "/index.html";
    const file = path.join(__dirname, "web", rel);
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
