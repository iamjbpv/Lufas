// Does a page only show a "prove you're human" check? Lufas never answers or avoids such a check. It shows the page to
// the user, who can do it: see browser.js and config/opencode/plugin/human-check.js.
'use strict';

// Runs in the page. Returns found, soft (a check that often passes by itself in a few seconds) and thin (little text yet).
function look() {
  const big = [...document.querySelectorAll('iframe')].filter(f => {
    const box = f.getBoundingClientRect(), style = getComputedStyle(f);
    return box.width >= 200 && box.height >= 150 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  });
  const text = (document.body?.innerText || '').replace(/\s+/g, ' ').trim(), title = document.title;
  // The check of a known service that covers the page. A small "I'm not a robot" box in a form is not one.
  const service = big.some(f => /captcha-delivery\.com|hcaptcha\.com\/.*frame=challenge|recaptcha\/(?:api2|enterprise)\/bframe|arkoselabs\.com|funcaptcha\.com/i.test(f.src))
    || Boolean(document.querySelector('#px-captcha, #challenge-form, #captcha-form[action*="sorry"], form[action*="/errors/validateCaptcha"], #captcha-container awswaf-captcha, awswaf-captcha'));
  const soft = Boolean(window._cf_chl_opt) || /^(?:just a moment|one moment, please|checking your browser)/i.test(title);
  // A page with hardly any words that asks for it.
  const words = text.length < 1500 && /(?:verify|confirm|prove|make sure|check)(?: that)? (?:you(?:['’]re| are)|it(?:['’]s| is) (?:actually )?you)[^.]{0,60}(?:human|robot|bot)|(?:are you|not) a (?:robot|bot)\b|(?:complete|solve)[^.]{0,30}(?:captcha|security (?:check|verification))|press (?:&|and) hold|unusual traffic from your/i.test(`${title} ${text}`);
  return { found: service || soft || words, soft: soft && !service, thin: text.length < 400 };
}

const isLocal = url => { try { return !/^https?:$/.test(new URL(url).protocol) || /^(?:localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(new URL(url).hostname); } catch { return true; } };
// https://www.klook.com/... becomes Klook
function siteOf(url) {
  const host = new URL(url).hostname.replace(/^www\./, ''), parts = host.split('.');
  if (/^[\d.]+$|^\[/.test(host)) return host; // a number has no name
  const name = parts.length > 2 && parts.at(-2).length <= 3 && parts.at(-1).length === 2 ? parts.at(-3) : parts.at(-2) || parts[0];
  return name[0].toUpperCase() + name.slice(1);
}

module.exports = { LOOK: `(${look})()`, isLocal, siteOf };
