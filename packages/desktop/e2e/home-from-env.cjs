// Loaded with `-r` into the main process of the app under test by the flow about updating programs.
// On a Mac, Electron takes the home folder from the account and not from HOME, so the app would not see
// the flow's own home, where the stand-in program sits as its own installer would leave it.
const { app } = require("electron");
const real = app.getPath.bind(app);
app.getPath = (name) => (name === "home" && process.env.HOME ? process.env.HOME : real(name));

// The app reads its own command line; take this preload back out of it.
const at = process.argv.indexOf(__filename);
if (at > 0 && process.argv[at - 1] === "-r") process.argv.splice(at - 1, 2);
