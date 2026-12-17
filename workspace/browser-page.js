// Runs for every page of the AI's browser. Playwright stops a screenshot after 5 seconds. A page full of photos often
// needs a little longer while the graphics card is busy with the AI, and then the AI had to take it again.
// Only screenshots get more time: a click that does not work should still fail fast.
const TIME = 20000; // less than the 30 seconds that opencode waits for a browser tool (opencode.json)
const patched = new WeakSet();

function giveTime(thing) {
  const kind = Object.getPrototypeOf(thing), take = kind.screenshot;
  if (patched.has(kind)) return;
  patched.add(kind);
  kind.screenshot = function (options = {}) { return take.call(this, { ...options, timeout: Math.max(options.timeout || 0, TIME) }); };
}

exports.default = async ({ page }) => {
  giveTime(page);
  giveTime(page.locator('body')); // a screenshot of one part of the page
};
