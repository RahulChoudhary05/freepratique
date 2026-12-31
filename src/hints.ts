import { utf8 } from './bytes.ts';
import { ASIDE } from './live.ts';
import type { CodeChange, Hint, PackageSnapshot } from './types.ts';

/** Words that people write next to a security fix, and seldom anywhere else. */
const WORDS = /\bCVE-\d{4}-\d{4,}\b|\bremote code execution\b|\bGHSA(?:-[a-z0-9]{4}){3}\b|\bvulnerable\b|\bvulnerabilit(?:y|ies)(?=[ .)]+[a-z(])|\bsecurity (?:fix|issue|hole|patch|problem|advisory|hardening|vulnerability)\b|\b(?:shell|sql|command|code|header|crlf|html|script|log|argument|option) injection\b|\b(?:path|directory) traversal\b|\bprototype[- ]pollution\b|\bre-?dos\b|\bdenial[- ]of[- ]service\b|\b(?:xss|csrf|ssrf)\b|\bcross-site\b|\bopen redirect\b|\battackers?\b|\bmalicious(?:ly)?\b|\buntrusted (?:input|data|html|code|content|user|value)|\bexploit(?:s|ed|able)?\b|\bzip[- ]slip\b|\bbrute[- ]force\b|\btiming attack\b/i;

interface Sign { id: string; /** Clear enough to count in a very large release too. */ plain?: true; says: string; new: RegExp; /** Must have been there before. */ old?: RegExp }
/** Each one is a well-known way to close a hole. It counts only where the old code of the same place did not have it. */
const SIGNS: Sign[] = [
  { id: 'words', plain: true, says: 'mentions an attack or a security problem next to the new code', new: WORDS },
  { id: 'prototype', says: 'now guards against changes to the prototype of every object', new: /['"`]__proto__['"`]|__proto__:\s*null|Object\.create\(\s*null\s*\)|withNullPrototype|[!=]==?\s*Object\.prototype\b(?!\.)/ },
  { id: 'command', plain: true, says: 'now starts a program without a shell', new: /\b(?:execFile|execFileSync|spawn|spawnSync)\s*\(|\bshell:\s*(?:false|!1)/, old: /\bexec(?:Sync)?\s*\(|\bshell:\s*(?:true|!0)/ },
  { id: 'compare', plain: true, says: 'now compares secrets in constant time', new: /\btimingSafeEqual\b|\bconstantTime(?:Equal|Compare)\b|\bsafeCompare\b/ },
  { id: 'path', says: 'now checks that a path stays inside its folder', new: /\.startsWith\(\s*['"`]\.\.|\.includes\(\s*['"`]\.\.['"`/\\]|\bisPathInside\b|\b(?:outside|escapes?) (?:of )?(?:the )?(?:root|base|target|allowed|project|working|output|destination)\b/ },
  { id: 'escape', says: 'now cleans or escapes a value', new: /\bescape(?:_\w+|[A-Z]\w*)\s*\(|\bsaniti[sz]e\w*|\bDOMPurify\b/ },
  { id: 'limit', says: 'now limits how much it accepts', new: /\bmax(?:Depth|Nesting|Recursion|Body\w*|Payload\w*|Header\w*|Decompressed\w*)\b|\bMAX_\w*(?:LENGTH|DEPTH|BYTES|NESTING|RECURSION|ITERATIONS|INPUT|KEYS|ENTRIES)\b|\b[Tt]oo (?:large|long|deep|many|deeply)\b|\bexceeds? (?:the )?max\w*/ },
  { id: 'origin', says: 'now checks who is asking', new: /\b(?:allowed_?(?:origins?|hosts?)|(?:validate|check|verify|assert|is_?(?:valid|allowed|trusted|same))_?\w{0,12}(?:origin|csrf|referer|signature|nonce|issuer|audience|redirect_?ur[il])|(?:expected|trusted|within)_?origin|require_?\w{0,12}(?:credentials|auth|login)|same_?origin|csrf_?token)\b|headers\.origin\b|['"`](?:Unauthorized|Forbidden)['"`]|\.status\(40[13]\)/i },
  { id: 'page', says: 'now limits what a page may load or who may frame it', new: /content-security-policy|x-frame-options|x-content-type-options|frame-ancestors/i },
  { id: 'random', says: 'now uses secure random numbers', new: /\brandomBytes\b|\brandomUUID\b|\bgetRandomValues\b|\brandomInt\b/, old: /\bMath\.random\b/ },
  { id: 'address', says: 'now refuses addresses that run code or point inside a network', new: /['"`/^|(]\s*javascript\s*\\?:|\bis_?(?:private|loopback|internal|reserved)_?(?:ip|address|host)\w*|\bdisallowed_?protocols?\b|\ballowed_?(?:protocols?|schemes?)\b/i },
  { id: 'line-break', says: 'now refuses line breaks or control characters in a value', new: /\[[^\]\n]{0,12}\\r\\n[^\]\n]{0,12}\]|\\x00-\\x1f|\\u0000-\\u001f/i },
  { id: 'transport', says: 'now asks for an encrypted or verified connection', new: /\brejectUnauthorized:\s*(?:true|!0)|\brequire_?(?:secure|tls|ssl)\b|\brequires? (?:tls|ssl|https)\b/i },
];

/** In a release with more changes than this, most signs turn up by chance. */
const MANY = 150;
/** A line this long is minified, and a new one there says little. */
const LONG = 400;
const cutLine = (s: string, at: number) => { const from = Math.max(0, at - 60); return s.slice(from, from + 200).trim(); };

/**
 * Looks for changes that have the shape of a security fix, whether or not anybody announced one.
 * A hint can only add urgency to an answer. It never makes an update look safer, because a release can fake every one of them.
 */
export function codeHints(changes: CodeChange[]): Hint[] {
  const out: Hint[] = [], oldText = new Map<string, string>();
  for (const c of changes) if (c.before !== undefined) for (const { file } of c.places) oldText.set(file, `${oldText.get(file) ?? ''}\n${c.before}`);
  for (const c of changes) {
    if (c.after === undefined || (c.type !== 'changed' && c.type !== 'added')) continue;
    const place = c.places.find(p => !ASIDE.test(p.file)); if (!place) continue;
    const old = c.before ?? '', had = new Set(old.split(/\r?\n/).map(l => l.trim()));
    const lines = c.after.split(/\r?\n/);
    for (const s of SIGNS) {
      if (!s.plain && changes.length > MANY) continue;
      // The unsafe call is often replaced by a new helper, so the old one is looked for in the whole file.
      if (s.new.test(old) || (s.old && !s.old.test(oldText.get(place.file) ?? ''))) continue;
      const i = lines.findIndex(l => !had.has(l.trim()) && (l.length < LONG || c.type === 'changed') && s.new.test(l)); if (i < 0) continue;
      const line = lines[i]!;
      out.push({ sign: s.id, message: s.says, name: c.name, file: place.file, line: place.line, evidence: cutLine(line, s.new.exec(line)!.index) });
    }
  }
  return out;
}

const LOG = /^(?:changelog|changes|history|release[-_ ]?notes|security)[^/]*$/i;
/** The package's own list of changes sometimes says it plainly, weeks before a database does. */
export function logHints(before: PackageSnapshot, after: PackageSnapshot): Hint[] {
  const out: Hint[] = [];
  for (const [path, f] of after.files) {
    const old = before.files.get(path);
    if (!LOG.test(path) || !old || f.bytes.length > 4 * 1024 * 1024) continue;
    const had = new Set(utf8(old.bytes).split(/\r?\n/).map(l => l.trim()));
    utf8(f.bytes).split(/\r?\n/).forEach((l, i) => { if (out.length < 5 && !had.has(l.trim()) && (WORDS.test(l) || /\bsecurity\b/i.test(l))) out.push({ sign: 'log', message: 'its list of changes mentions security', file: path, line: i + 1, evidence: cutLine(l.trim(), 60) }); });
  }
  return out;
}
