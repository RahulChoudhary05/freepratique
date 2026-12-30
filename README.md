# FreePratique

**Read an npm update before it runs.** FreePratique compares two versions of an npm package and gives one of four answers, with the lines that prove it.

| Answer | Means |
|---|---|
| **NOW** | It fixes a published security problem, and no warning sign or open note came with it. Other code changes may be included. |
| **WAIT** | It can do something the old version could not, such as start programs or run a script during install. Or it is known malware, or has a new published problem of its own. |
| **ROUTINE** | No code that runs has changed. |
| **UNSURE** | Something changed. No warning signs, but the tool cannot tell what the change is for. |

Package archives are read in memory. They are never installed, saved or run. The website keeps results, with excerpts of changed code, in your own browser.

## Try it

In the browser: [freepratique.pages.dev](https://freepratique.pages.dev). On the command line, with Node.js 22.13 or newer:

```
npx freepratique check @sentry/nextjs 9.47.1 9.47.2
```

`check <package>` compares the latest version with the one before. A version listed as malware is passed over. Options: `--all`, `--json`, `--registry <url>`. Exit codes: 0 finished, 1 WAIT or known malware, 2 no answer.

## How it works

1. Downloads both archives from npm and checks them against npm's published hash.
2. Parses every JavaScript file and splits it into functions and statements. Comments and formatting are ignored. The order of statements, every other file and package.json are compared as well.
3. Compares what the two versions are able to do. Only new abilities count.
4. Looks up published problems and known malware on osv.dev.

## Measured on 29 December 2026

On 78 ordinary releases: 72 UNSURE, 3 ROUTINE, 3 WAIT. All three WAIT answers were harmless projects. In 20 of the 72 UNSURE releases the package's own code had not changed, and 14 of those only asked for other versions of their dependencies.

On 58 random releases that fix a published security problem: 38 NOW, 20 UNSURE, 0 WAIT, and all 58 answers named the fixed problem. These problems were already published, so this does not show that it can find a fix before the warning.

UNSURE is this common on purpose: an answer is only ROUTINE when no code changed and every other file and package.json field that could matter is accounted for.

## What it cannot do yet

- Recognise a security fix that nobody has announced. That is the next step.
- Tell whether your own app uses the changed code.
- Its catch rate on real malware has not been measured yet. A test on a public malware collection is planned.
- A quiet result means "no known warning sign". It is not proof of safety.

- It looks problems up on osv.dev, which takes npm advisories from GitHub's database. That database listed fixes a median of 23 days after release (1,182 pairs, see the [research page](https://freepratique.pages.dev/research)), so NOW can be that late.
- Very large packages are slow. Next.js took about 85 seconds and 2 GB of memory on an 8 GB laptop.

## Project layout

- `src/`: the engine and command line. One runtime dependency, `acorn`.
- `test/`: tests, none of which use the network. Run `npm run check`.
- `research/`: the releases and scripts behind the numbers above. `node research/measure.ts 0 1`, then `node research/measure.ts join`. For the fixes, `node research/measure-fixes.ts`.
- `site/`: the website (Astro). It runs the same engine in the visitor's browser. `npm install`, then `npm run dev` inside `site`.

Built by [Rahul Choudhary](https://freepratique.pages.dev/about). MIT licence.
