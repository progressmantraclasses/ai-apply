import { sameSkill } from '../ai/quality/skills';

export interface RoadmapSkill {
  skill: string;
  /** In how many of the analysed jobs this skill was missing. */
  jobsAsking: number;
  share: number;
  /** Rough time to reach a "can put it on a resume" level. */
  estimatedWeeks: number;
  resources: Array<{ label: string; url: string }>;
  firstStep: string;
}

const RESOURCE_MAP: Record<string, Array<{ label: string; url: string }>> = {
  react: [{ label: 'React official tutorial', url: 'https://react.dev/learn' }],
  typescript: [{ label: 'TypeScript handbook', url: 'https://www.typescriptlang.org/docs/handbook/intro.html' }],
  javascript: [{ label: 'javascript.info', url: 'https://javascript.info/' }],
  python: [{ label: 'Python official tutorial', url: 'https://docs.python.org/3/tutorial/' }],
  sql: [{ label: 'SQLBolt interactive lessons', url: 'https://sqlbolt.com/' }],
  java: [{ label: 'Dev.java learn', url: 'https://dev.java/learn/' }],
  docker: [{ label: 'Docker get started', url: 'https://docs.docker.com/get-started/' }],
  kubernetes: [{ label: 'Kubernetes basics', url: 'https://kubernetes.io/docs/tutorials/kubernetes-basics/' }],
  git: [{ label: 'Pro Git book', url: 'https://git-scm.com/book/en/v2' }],
  'node.js': [{ label: 'Node.js learn', url: 'https://nodejs.org/en/learn' }],
  aws: [{ label: 'AWS Skill Builder (free tier)', url: 'https://skillbuilder.aws/' }],
  mongodb: [{ label: 'MongoDB University', url: 'https://learn.mongodb.com/' }],
  postgresql: [{ label: 'PostgreSQL tutorial', url: 'https://www.postgresqltutorial.com/' }],
  'machine learning': [{ label: 'Google ML crash course', url: 'https://developers.google.com/machine-learning/crash-course' }],
  excel: [{ label: 'Microsoft Excel training', url: 'https://support.microsoft.com/excel' }],
  'power bi': [{ label: 'Power BI learning path', url: 'https://learn.microsoft.com/power-bi/' }],
  tableau: [{ label: 'Tableau free training', url: 'https://www.tableau.com/learn/training' }],
};

const HARD = /kubernetes|aws|azure|gcp|terraform|machine learning|spark|hadoop|system design/i;
const EASY = /git|excel|jira|postman|figma|html|css/i;

export function buildRoadmap(missingPerJob: string[][], limit = 6): RoadmapSkill[] {
  const total = missingPerJob.length || 1;
  const buckets: Array<{ skill: string; count: number }> = [];
  for (const missing of missingPerJob) {
    for (const skill of new Set(missing)) {
      const found = buckets.find((b) => sameSkill(b.skill, skill));
      if (found) found.count += 1;
      else buckets.push({ skill, count: 1 });
    }
  }
  return buckets
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map(({ skill, count }) => {
      const key = skill.toLowerCase();
      const resources = RESOURCE_MAP[key] ?? [
        { label: `${skill} on roadmap.sh`, url: `https://roadmap.sh/search?q=${encodeURIComponent(skill)}` },
        { label: `${skill} beginner course on YouTube`, url: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${skill} full course for beginners`)}` },
      ];
      return {
        skill,
        jobsAsking: count,
        share: Math.round((count / total) * 100),
        estimatedWeeks: HARD.test(skill) ? 6 : EASY.test(skill) ? 1 : 3,
        resources,
        firstStep: `Finish one beginner tutorial, then build a small project using ${skill} and add it to your resume.`,
      };
    });
}
