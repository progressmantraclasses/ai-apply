/**
 * Skill & keyword taxonomy with aliases. Replaces the old 35-word TECH_VOCABULARY.
 *
 * - `canonical`  : display name used everywhere
 * - `aliases`    : other spellings that mean the same thing ("k8s" = Kubernetes)
 * - `category`   : lets callers treat tech terms strictly (grounding) and soft/functional terms leniently (ATS)
 * - `strict`     : short/ambiguous names ("Go", "R", "C") that only match in list-like contexts
 */

export type SkillCategory = 'language' | 'framework' | 'database' | 'cloud' | 'tool' | 'data' | 'design' | 'business' | 'soft';

export interface SkillEntry {
  canonical: string;
  aliases?: string[];
  category: SkillCategory;
  strict?: boolean;
}

const s = (canonical: string, category: SkillCategory, aliases: string[] = [], strict = false): SkillEntry => ({
  canonical,
  category,
  aliases,
  strict,
});

export const SKILLS: SkillEntry[] = [
  // languages
  s('TypeScript', 'language', ['ts']),
  s('JavaScript', 'language', ['js', 'ecmascript', 'es6']),
  s('Python', 'language', ['py']),
  s('Java', 'language'),
  s('Go', 'language', ['golang'], true),
  s('Rust', 'language'),
  s('C++', 'language', ['cpp']),
  s('C#', 'language', ['csharp', 'c sharp']),
  s('C', 'language', [], true),
  s('R', 'language', [], true),
  s('PHP', 'language'),
  s('Ruby', 'language'),
  s('Swift', 'language'),
  s('Kotlin', 'language'),
  s('Scala', 'language'),
  s('Dart', 'language'),
  s('SQL', 'language'),
  s('Bash', 'language', ['shell scripting']),
  s('HTML', 'language', ['html5']),
  s('CSS', 'language', ['css3']),
  // frontend / backend frameworks
  s('React', 'framework', ['react.js', 'reactjs']),
  s('Next.js', 'framework', ['nextjs']),
  s('Vue', 'framework', ['vue.js', 'vuejs']),
  s('Nuxt', 'framework', ['nuxt.js']),
  s('Angular', 'framework', ['angularjs']),
  s('Svelte', 'framework', ['sveltekit']),
  s('Redux', 'framework'),
  s('Tailwind CSS', 'framework', ['tailwind', 'tailwindcss']),
  s('Bootstrap', 'framework'),
  s('Node.js', 'framework', ['node', 'nodejs', 'node js']),
  s('Express', 'framework', ['express.js', 'expressjs']),
  s('NestJS', 'framework', ['nest.js', 'nest js']),
  s('FastAPI', 'framework'),
  s('Django', 'framework'),
  s('Flask', 'framework'),
  s('Spring Boot', 'framework', ['springboot']),
  s('Laravel', 'framework'),
  s('Ruby on Rails', 'framework', ['rails']),
  s('ASP.NET', 'framework', ['.net', 'dotnet', 'asp.net core']),
  s('React Native', 'framework'),
  s('Flutter', 'framework'),
  s('GraphQL', 'framework', ['apollo']),
  s('REST APIs', 'framework', ['rest api', 'restful', 'restful apis']),
  s('gRPC', 'framework'),
  s('WebSockets', 'framework', ['websocket', 'socket.io']),
  s('Prisma', 'framework'),
  s('Jest', 'tool'),
  s('Playwright', 'tool'),
  s('Cypress', 'tool'),
  s('Selenium', 'tool'),
  s('Pytest', 'tool'),
  // databases / messaging
  s('PostgreSQL', 'database', ['postgres', 'postgre', 'psql']),
  s('MySQL', 'database'),
  s('MongoDB', 'database', ['mongo']),
  s('Redis', 'database'),
  s('SQLite', 'database'),
  s('DynamoDB', 'database'),
  s('Elasticsearch', 'database', ['elastic search', 'opensearch']),
  s('Snowflake', 'data'),
  s('BigQuery', 'data'),
  s('Kafka', 'tool', ['apache kafka']),
  s('RabbitMQ', 'tool'),
  s('BullMQ', 'tool'),
  // cloud / devops
  s('AWS', 'cloud', ['amazon web services', 'ec2', 's3', 'lambda']),
  s('GCP', 'cloud', ['google cloud', 'google cloud platform']),
  s('Azure', 'cloud', ['microsoft azure']),
  s('Docker', 'cloud', ['containerization', 'dockerized']),
  s('Kubernetes', 'cloud', ['k8s']),
  s('Terraform', 'cloud', ['infrastructure as code', 'iac']),
  s('CI/CD', 'cloud', ['ci cd', 'cicd', 'continuous integration', 'continuous delivery', 'continuous deployment']),
  s('GitHub Actions', 'cloud'),
  s('Jenkins', 'cloud'),
  s('Linux', 'cloud'),
  s('Nginx', 'cloud'),
  s('Git', 'tool', ['github', 'gitlab', 'version control']),
  s('Microservices', 'framework', ['microservice', 'micro-services']),
  s('System Design', 'framework', ['distributed systems']),
  // data / ml
  s('Machine Learning', 'data', ['ml']),
  s('Deep Learning', 'data'),
  s('NLP', 'data', ['natural language processing']),
  s('LLMs', 'data', ['llm', 'large language models', 'generative ai', 'genai']),
  s('PyTorch', 'data'),
  s('TensorFlow', 'data'),
  s('scikit-learn', 'data', ['sklearn', 'scikit learn']),
  s('Pandas', 'data'),
  s('NumPy', 'data'),
  s('Apache Spark', 'data', ['spark', 'pyspark']),
  s('Airflow', 'data', ['apache airflow']),
  s('dbt', 'data'),
  s('Tableau', 'data'),
  s('Power BI', 'data', ['powerbi']),
  s('Excel', 'data', ['microsoft excel', 'advanced excel']),
  s('Data Analysis', 'data', ['data analytics']),
  s('A/B Testing', 'data', ['ab testing', 'a/b tests', 'experimentation']),
  s('Statistics', 'data'),
  // design / product
  s('Figma', 'design'),
  s('UI/UX', 'design', ['ui ux', 'ux design', 'ui design', 'user experience', 'user interface']),
  s('Wireframing', 'design', ['wireframes', 'prototyping']),
  s('Adobe Photoshop', 'design', ['photoshop']),
  s('Adobe Illustrator', 'design', ['illustrator']),
  s('Product Management', 'business', ['product manager', 'product roadmap', 'roadmapping']),
  s('Agile', 'business', ['scrum', 'kanban', 'sprint planning']),
  s('Jira', 'tool'),
  // business / marketing / sales / finance
  s('SEO', 'business', ['search engine optimization']),
  s('Content Marketing', 'business', ['content strategy']),
  s('Google Analytics', 'business', ['ga4']),
  s('Social Media Marketing', 'business', ['social media']),
  s('Email Marketing', 'business'),
  s('Copywriting', 'business'),
  s('Salesforce', 'business', ['sfdc']),
  s('HubSpot', 'business'),
  s('CRM', 'business', ['customer relationship management']),
  s('Lead Generation', 'business'),
  s('B2B Sales', 'business', ['b2b']),
  s('Account Management', 'business'),
  s('Financial Modeling', 'business', ['financial modelling']),
  s('Budgeting', 'business', ['forecasting']),
  s('Accounting', 'business', ['bookkeeping']),
  s('Recruiting', 'business', ['talent acquisition']),
  s('Customer Support', 'business', ['customer service', 'customer success']),
  s('Operations', 'business', ['process improvement']),
  s('Project Management', 'business', ['pmp']),
  // soft / leadership (lenient: ATS only, never used to reject text)
  s('Leadership', 'soft', ['team lead', 'led a team', 'team leadership']),
  s('Mentoring', 'soft', ['mentorship', 'mentored']),
  s('Stakeholder Management', 'soft', ['stakeholders']),
  s('Communication', 'soft', ['communication skills']),
  s('Problem Solving', 'soft', ['problem-solving']),
  s('Cross-functional Collaboration', 'soft', ['cross functional', 'cross-functional']),
  s('Technical Writing', 'soft', []),
];

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

interface Compiled {
  entry: SkillEntry;
  re: RegExp;
}

function compile(entry: SkillEntry): Compiled {
  const names = [entry.canonical, ...(entry.aliases ?? [])];
  if (entry.strict) {
    // Ambiguous short names: only match when written like a skill ("Go,", "/ R /", "C, C++"), or via an explicit alias.
    const aliasNames = (entry.aliases ?? []).map(esc);
    const list = String.raw`(?:^|[,/|•·;:()\n]\s*)${esc(entry.canonical)}(?=\s*(?:[,/|•·;:()\n]|$))`;
    const parts = [list, ...aliasNames.map((a) => String.raw`(?<![a-z0-9])${a}(?![a-z0-9])`)];
    return { entry, re: new RegExp(parts.join('|'), 'i') };
  }
  const alt = names
    .sort((a, b) => b.length - a.length)
    .map(esc)
    .join('|');
  // Boundaries that also work for names ending in symbols (C++, C#, Node.js, CI/CD).
  return { entry, re: new RegExp(String.raw`(?<![a-z0-9+#.])(?:${alt})(?![a-z0-9+#]|\.[a-z])`, 'i') };
}

const COMPILED: Compiled[] = SKILLS.map(compile);
const BY_NAME = new Map<string, SkillEntry>();
for (const e of SKILLS) {
  BY_NAME.set(e.canonical.toLowerCase(), e);
  for (const a of e.aliases ?? []) BY_NAME.set(a.toLowerCase(), e);
}

/** Maps any spelling to its canonical skill name (or null when unknown). */
export function canonicalSkill(name: string): string | null {
  return BY_NAME.get(name.trim().toLowerCase())?.canonical ?? null;
}

export function skillCategory(name: string): SkillCategory | null {
  return BY_NAME.get(name.trim().toLowerCase())?.category ?? null;
}

/** All known skills mentioned in `text`, canonical names, in taxonomy order. */
export function extractSkills(text: string, opts: { categories?: SkillCategory[] } = {}): string[] {
  const t = text || '';
  if (!t) return [];
  const out: string[] = [];
  for (const { entry, re } of COMPILED) {
    if (opts.categories && !opts.categories.includes(entry.category)) continue;
    if (re.test(t)) out.push(entry.canonical);
  }
  return out;
}

/** Technical categories only: used for grounding, where a missing "soft skill" must not fail a draft. */
export const TECH_CATEGORIES: SkillCategory[] = ['language', 'framework', 'database', 'cloud', 'tool', 'data'];

export function extractTechSkills(text: string): string[] {
  return extractSkills(text, { categories: TECH_CATEGORIES });
}

/** True when `a` and `b` are the same skill under aliasing. */
export function sameSkill(a: string, b: string): boolean {
  const ca = canonicalSkill(a) ?? a.trim().toLowerCase();
  const cb = canonicalSkill(b) ?? b.trim().toLowerCase();
  return ca.toLowerCase() === cb.toLowerCase();
}

export interface JdKeywords {
  /** Skills mentioned in a "requirements / must have" style area or repeated, weighted higher. */
  mustHave: string[];
  niceToHave: string[];
  all: string[];
  /** Frequency of each canonical skill in the JD. */
  counts: Record<string, number>;
}

const NICE_HEADER = /(nice to have|good to have|preferred|bonus|plus|desirable|optional)/i;

/** Splits a JD into must-have vs nice-to-have skills by section headings and repetition. */
export function extractJdKeywords(jd: string): JdKeywords {
  // "You will excel in..." is a verb, not the spreadsheet.
  const text = (jd || '').replace(/\bexcel(?=\s+(?:in|at|as|within)\b)/g, 'succeed');
  const lines = text.split(/\r?\n/);
  let inNice = false;
  const niceChunks: string[] = [];
  const mainChunks: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const looksLikeHeading = trimmed.length < 60 && /[:：]$|^[A-Z][A-Za-z /&-]{2,40}$/.test(trimmed);
    if (looksLikeHeading) inNice = NICE_HEADER.test(trimmed);
    // Inline "(nice to have)" / "preferred:" on a bullet also marks it.
    if (inNice || NICE_HEADER.test(trimmed)) niceChunks.push(trimmed);
    else mainChunks.push(trimmed);
  }
  const counts: Record<string, number> = {};
  for (const skill of extractSkills(text)) {
    const re = COMPILED.find((c) => c.entry.canonical === skill)?.re;
    if (!re) continue;
    const g = new RegExp(re.source, 'gi');
    counts[skill] = (text.match(g) ?? []).length || 1;
  }
  const niceSkills = new Set(extractSkills(niceChunks.join('\n')));
  const mainSkills = new Set(extractSkills(mainChunks.join('\n')));
  const all = Object.keys(counts);
  const mustHave = all.filter((k) => mainSkills.has(k) || (counts[k] ?? 0) >= 2 || !niceSkills.has(k));
  const niceToHave = all.filter((k) => !mustHave.includes(k));
  return { mustHave, niceToHave, all, counts };
}
