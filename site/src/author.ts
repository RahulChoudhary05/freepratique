/** One description of the author, used by every page, so search engines see the same person everywhere. */
export const REPO = 'https://github.com/RahulChoudhary05/freepratique';
export const HOME = 'https://rahulchoudhary05.vercel.app/';
/** The portfolio already describes this person under this id. Using the same one ties the two sites together. */
const ID = `${HOME}#person`;
export const PROFILES = [
  ['Portfolio', HOME], ['GitHub', 'https://github.com/RahulChoudhary05'], ['npm', 'https://www.npmjs.com/~rahulchoudhary21'], ['LinkedIn', 'https://www.linkedin.com/in/rahulchoudhary210505/'],
] as const;

/** Short form, for "author" on articles and software. */
export const author = { '@type': 'Person', '@id': ID, name: 'Rahul Choudhary', url: 'https://freepratique.pages.dev/about' };
export const person = {
  '@type': 'Person', '@id': ID, name: 'Rahul Choudhary', alternateName: 'RahulChoudhary05', jobTitle: 'Full Stack AI Developer', url: HOME,
  description: 'Full Stack AI Developer in India. Author of FreePratique, durabolt, willboot, Querion, MedoShield and ComboFinder.',
  image: 'https://freepratique.pages.dev/rahul-choudhary.jpg',
  alumniOf: { '@type': 'CollegeOrUniversity', name: 'Chandigarh University' },
  knowsAbout: ['npm supply chain security', 'Agentic AI', 'LLM integration', 'TypeScript', 'Node.js', 'React', 'FastAPI', 'PostgreSQL', 'WebAssembly'],
  sameAs: PROFILES.map(p => p[1]),
};
