// Test preload: make chalk emit ANSI colors even though the fake stdout is not a TTY,
// so theme tests can assert on color codes. Frame assertions strip ANSI anyway.
process.env.FORCE_COLOR = "1";

// A test that fails before its own unmount() would leave Ink apps polling a
// closed database into every test after it; unmount whatever is left.
// Dynamic imports on purpose: static ones are hoisted above the FORCE_COLOR
// line, and Ink's chalk would then load with colors off.
const { afterEach } = await import("bun:test");
const { unmountAll } = await import("./ink-harness");
afterEach(() => { unmountAll(); });

// The opening screen stays up for two seconds for a reader; a test has
// nothing to read. This takes about a minute off the suite.
const { setSplashMs } = await import("../components/loading");
setSplashMs(450);

// Tests serve feeds, OPML files and images from a local server, as a home
// Bubo server reading its own network would (net/guarded-fetch.ts). The guard's
// own tests say what they allow explicitly.
process.env.BUBO_ALLOW_PRIVATE_ADDRESSES = "1";
