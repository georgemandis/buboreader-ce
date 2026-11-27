// Imported first by tui.tsx. A SIGUSR1 with no listener kills a Bun process,
// and the Go server sends one to every interactive child when a deploy
// drains. These no-op listeners cover the window before useDrain installs
// its own (database open, migrations, the App import) and after the app
// unmounts; useDrain reads an existing drain.json on mount, so a drain that
// began during startup is still shown.
process.on("SIGUSR1", () => {});
process.on("SIGUSR2", () => {});
