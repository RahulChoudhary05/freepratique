# FreePratique

**Should you install this npm update?** FreePratique compares two versions of a package and gives you one answer, with the lines of code that prove it.

**[Try it in your browser](https://freepratique.pages.dev/check)** · [How it works](https://freepratique.pages.dev/how-it-works) · [Every rule](https://freepratique.pages.dev/rules) · [Research](https://freepratique.pages.dev/research) · [Docs](https://freepratique.pages.dev/docs)

```bash
npx freepratique check tinypool 2.1.1 2.1.2
```

```text
 NOW   tinypool  2.1.1 → 2.1.2
  It fixes 1 published security problem, and no warning signs were found.

  Security problems this version fixes
  • GHSA-85c8-ppgw-ccpr (critical)  Tinypool: Prototype Pollution Gadget to RCE in run() options

  Looks like part of a security fix
  ◆ Tinypool.run now guards against changes to the prototype of every object
      dist/index.js:712
```

This is part of a real result. The changed lines of code follow it. No account and no API key.

## The problem

Every npm update is code from a stranger, and it can go wrong in two opposite ways:

```text
                     a new version appears
                              │
              ┌───────────────┴───────────────┐
              │                               │
     You update too LATE             You update too SOON
              │                               │
     It closed a security hole,      It was tampered with,
     and you still run the           and it now runs on
     old, open version.              your machine.
```

A version number tells you neither. The code does.

## The four answers

| Answer | What it means | What to do |
|---|---|---|
| **NOW** | It fixes a published security problem, and no warning sign was found. Other changes may be included. | Install it today. |
| **WAIT** | It can do something risky that the old version could not, or it is known malware, or it has a new published problem. | Read the marked lines first. |
| **ROUTINE** | Nothing that runs has changed. | Update whenever you like. |
| **UNSURE** | Something changed. No warning sign, but the tool cannot tell what the change is for. | Read the listed changes. |

## How it works

```text
   old version          new version
        └─────────┬──────────┘
                  ▼
   1  Download    both archives, checked against npm's hash
   2  Read        the JavaScript, without comments or formatting
   3  Compare     what changed, and what the update can newly do
   4  Look up     published problems and known malware on osv.dev
                  │
                  ▼
     NOW  ·  WAIT  ·  ROUTINE  ·  UNSURE
```

**The package is never installed, saved to disk or run.** It is only read, in memory.

### How it picks the answer

The questions are asked from top to bottom. The first **yes** decides.

```text
 1  Is it known malware, does it add a published
    problem, or does it gain a risky ability?  ── yes ──>  WAIT
    │ no
 2  Is there something in it the tool
    could not read or judge?  ─────────────────── yes ──>  UNSURE
    │ no
 3  Does it fix a published security problem?  ── yes ──>  NOW
    │ no
 4  Is everything that could run
    still the same?  ──────────────────────────── yes ──>  ROUTINE
    │ no
    └────────────────────────────────────────────────────>  UNSURE
```

### What counts as a warning sign

Only what is **new** in the update counts. Some examples:

| Kind | Example |
|---|---|
| Install scripts | A new `postinstall` that runs by itself during install |
| New abilities | Code that can now start other programs |
| Odd dependencies | One installed from a web address instead of npm, or one published only days ago |
| Hiding | Invisible characters, or code that reads differently from how it runs |
| Leaks | An anonymous drop point such as a request inbox, a tunnel or a chat webhook |
| Public records | The version is listed as malware, or has a new published problem |

The full list is on the [rules page](https://freepratique.pages.dev/rules).

### Signs of a quiet fix

Many security fixes ship without a word about security. FreePratique points at changes that have the shape of one, such as a new `__proto__` guard, a shell that is no longer used, or a new check of the origin. These signs only say "read this sooner". They never lead to NOW, because a hacked release could fake them.

## Use it

### Command line

Needs Node.js 22.13 or newer. Nothing to install first.

| Command | Compares |
|---|---|
| `npx freepratique check axios` | The latest version with the one before it |
| `npx freepratique check axios 1.13.0` | That version with the one before it |
| `npx freepratique check axios 1.12.0 1.13.0` | Any two versions |

### A whole lockfile

One update often changes dozens of packages. This checks every one that differs, including those that other packages pull in:

```bash
git show main:package-lock.json > old.json
npx freepratique lock old.json package-lock.json
```

It reads `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml` and `bun.lock`. It also warns when the lockfile itself looks edited by hand: another hash for the same version, a new download address, or an address that belongs to another package.

### Options

| Option | Does |
|---|---|
| `--all` | Shows every change and note |
| `--json` | Prints the full result as JSON |
| `--markdown` | Prints a summary for a pull request |
| `--registry <url>` | Uses another npm registry |

### In a pull request

```yaml
# .github/workflows/dependencies.yml
name: Dependencies
on:
  pull_request:
    paths: [package-lock.json]
permissions:
  contents: read
jobs:
  freepratique:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 24
      - uses: RahulChoudhary05/freepratique@v0.2.0
```

The result is on the summary page of the run. The step fails on WAIT, or when a package could not be checked. Set `fail: never` to only report.

### In any build

The exit code is enough to stop a build:

| Exit code | Means |
|---|---|
| `0` | Finished: NOW, ROUTINE or UNSURE |
| `1` | WAIT, or known malware |
| `2` | A check could not run, so there is no full answer |

```yaml
# Fails if the answer is WAIT.
- run: npx --yes freepratique@0.2.0 check axios 1.12.0 1.13.0
```

### As a library

```js
import { checkUpdate } from 'freepratique';

const report = await checkUpdate('tinypool', { from: '2.1.1', to: '2.1.2' });

console.log(report.verdict);  // 'NOW'
console.log(report.reasons);  // why, in plain sentences
console.log(report.findings); // each with its rule and message, and the file and line where there is one
```

### In the browser

[freepratique.pages.dev/check](https://freepratique.pages.dev/check) runs the same engine on your own device. It can also check every package in a `package.json` or `package-lock.json`.

## Does it work?

Measured on 31 December 2026 with version 0.2. The releases and scripts are in [`research/`](https://github.com/RahulChoudhary05/freepratique/tree/main/research), so you can repeat it.

```text
58 releases that fix a published security problem

  NOW      ███████████████████                    38
  UNSURE   ██████████                             20
  WAIT                                             0
  ROUTINE                                          0

78 ordinary releases, picked at random

  UNSURE   ████████████████████████████████████   72
  ROUTINE  █▌                                      3
  WAIT     █▌                                      3

One block is two releases.
```

- **Security fixes:** all 58 answers named the right problem, and none was a false WAIT. These problems were already published.
- **Ordinary releases:** all 3 WAIT answers were harmless projects. The lookup of published problems was switched off for this test, to see the code rules alone, so NOW was not possible.
- **Quiet fixes:** without looking at any advisory, the signs showed up in 12 of 29 real fixes (41%) and 4 of 49 ordinary releases (8%). These are releases that were not looked at while the signs were written.
- **UNSURE is common on purpose.** The tool says ROUTINE only when nothing that could matter has changed. It does not guess.

## What it cannot do yet

- **Find every quiet fix.** The signs miss more than half of them, and NOW still needs a published problem. The database behind `npm audit`, which osv.dev also uses for npm advisories, listed fixes a median of 23 days after release ([1,182 cases](https://freepratique.pages.dev/research)).
- **Tell whether your app uses the changed code.**
- **Give a malware catch rate.** It has not been measured yet. A test on a public malware collection is planned.
- **Be quick on huge packages.** Next.js took about 85 seconds and 2 GB of memory on an 8 GB laptop.

No warning sign is not proof of safety.

## Privacy

There is no tracking and no FreePratique server that sees your checks. Package names and versions go to the npm registry and osv.dev, because that is where the data comes from.

## Work on the code

```bash
git clone https://github.com/RahulChoudhary05/freepratique.git
cd freepratique
npm ci
npm run check
```

| Folder | Holds |
|---|---|
| `src/` | The engine and command line. One runtime dependency: `acorn` |
| `test/` | 408 tests. None of them use the network |
| `research/` | The data and scripts behind the numbers above |
| `action.yml` | The GitHub Action, with its script in `action.sh` |
| `site/` | The website, built with Astro. `npm ci`, then `npm run dev` |

Found a wrong answer? [Open an issue](https://github.com/RahulChoudhary05/freepratique/issues) with the package name and both versions.

## Why the name

*Free pratique* is the permission a ship gets to enter a port once it is accepted as free of disease. A plain yellow flag asks for it. The logo is that flag, drawn as a Q.

---

Built by [Rahul Choudhary](https://freepratique.pages.dev/about) · [MIT licence](https://github.com/RahulChoudhary05/freepratique/blob/main/LICENSE)
